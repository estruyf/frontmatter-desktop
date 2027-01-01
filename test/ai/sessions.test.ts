import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiError, AiSessions, insideFolder, type AiEvent, type AiSessionsOptions } from '../../src/local/ai/sessions';
import { detectTools, findOnPath, type AiToolSpec } from '../../src/local/ai/tools';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const fake = (...flags: string[]): AiToolSpec => ({ id: 'fake', name: 'Fake', command: process.execPath, args: [FAKE, ...flags] });

let folder = '';
let outside = '';
let children: ChildProcessWithoutNullStreams[] = [];
let sessions: AiSessions;

const make = (options: AiSessionsOptions = {}) =>
  new AiSessions({
    killGraceMs: 300,
    spawn: (command, args, spawnOptions) => {
      const child = spawn(command, args, spawnOptions);
      children.push(child);
      return child;
    },
    ...options,
  });

const alive = (pid: number | undefined) => {
  if (!pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const running = () => children.filter((child) => alive(child.pid));

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) {
      throw new Error('Waited too long.');
    }
    await new Promise((done) => setTimeout(done, 10));
  }
}

/** Polls a chat, as the editor does, until the turn is over. */
async function turn(id: string, after = 0, stop: (event: AiEvent) => boolean = (event) => event.type === 'done' || event.type === 'error'): Promise<AiEvent[]> {
  const seen: AiEvent[] = [];
  let next = after;
  await until(() => {
    const result = sessions.events(id, next);
    seen.push(...result.events);
    next = result.next;
    return seen.some(stop);
  });
  return seen;
}

const said = (events: AiEvent[]) => events.map((event) => (event.type === 'text' ? event.text : '')).join('');
const files: Record<string, string> = { 'post.md': 'unsaved text of the page' };
const readFile = async (path: string) => files[path] ?? null;

beforeEach(async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'fm-ai-')));
  folder = join(base, 'site');
  outside = join(base, 'elsewhere');
  await mkdir(folder);
  await mkdir(outside);
  await writeFile(join(outside, 'secret.txt'), 'secret');
  children = [];
  sessions = make();
});

afterEach(async () => {
  await sessions.closeAll();
  for (const child of running()) {
    child.kill('SIGKILL');
  }
  await rm(join(folder, '..'), { recursive: true, force: true });
});

describe('ask', () => {
  it('returns what the tool said, and leaves no process', async () => {
    expect(await sessions.ask({ tool: fake(), cwd: folder, prompt: 'A title, please' })).toEqual({ text: 'Hello, world.' });
    expect(children).toHaveLength(1);
    await until(() => running().length === 0);
  });

  it('gives the tool no file and no permission', async () => {
    await writeFile(join(folder, 'on-disk.md'), 'on disk');
    const ask = async (prompt: string) => (await sessions.ask({ tool: fake(), cwd: folder, prompt })).text;
    expect(await ask('read:on-disk.md')).toContain('[read refused:');
    // What it said before it tried something is not part of the answer.
    expect(await ask('write:new.md')).toMatch(/^\[write refused:/);
    expect(await ask('permission')).toBe('[permission: no]');
    expect(existsSync(join(folder, 'new.md'))).toBe(false);
  });

  it('sets the model when the tool offers it', async () => {
    expect((await sessions.ask({ tool: fake('--models'), cwd: folder, prompt: 'which-model', model: 'large' })).text).toBe('model=large mode=ask level=low');
    // A tool without models answers all the same.
    expect((await sessions.ask({ tool: fake(), cwd: folder, prompt: 'which-model', model: 'large' })).text).toBe('model=small mode=ask level=low');
  });

  it('times out, and the tool is gone', async () => {
    const error = await sessions.ask({ tool: fake(), cwd: folder, prompt: 'hang', timeoutMs: 300 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).code).toBe('timeout');
    expect((error as AiError).message).toBe('Fake took too long to answer. Try again.');
    expect(children).toHaveLength(1);
    expect(running()).toHaveLength(0);
  });

  it('stops a tool that never answers, or won’t go', async () => {
    const silent = await sessions.ask({ tool: fake('--silent'), cwd: folder, prompt: 'hi', timeoutMs: 300 }).catch((e: unknown) => e);
    expect((silent as AiError).code).toBe('timeout');
    const stubborn = await sessions.ask({ tool: fake('--stubborn'), cwd: folder, prompt: 'deaf', timeoutMs: 300 }).catch((e: unknown) => e);
    expect((stubborn as AiError).code).toBe('timeout');
    expect(children).toHaveLength(2);
    expect(running()).toHaveLength(0);
  });

  it('takes what the tool started along', async () => {
    if (process.platform === 'win32') {
      return;
    }
    let grandchild = 0;
    const own = make({
      spawn: (command, args, options) => {
        const child = spawn(command, args, options);
        child.stderr.on('data', (data: Buffer) => {
          grandchild = Number(/child (\d+)/.exec(String(data))?.[1] ?? grandchild);
        });
        return child;
      },
    });
    await own.ask({ tool: fake('--child'), cwd: folder, prompt: 'hi' });
    expect(grandchild).toBeGreaterThan(0);
    await until(() => !alive(grandchild));
  });

  it('stops on abort', async () => {
    const controller = new AbortController();
    const asked = sessions.ask({ tool: fake(), cwd: folder, prompt: 'hang', signal: controller.signal }).catch((e: unknown) => e);
    await until(() => children.length === 1);
    controller.abort();
    expect(((await asked) as AiError).code).toBe('stopped');
    expect(running()).toHaveLength(0);
  });

  it('says so in plain words when the tool is missing, not signed in, or breaks', async () => {
    const missing = await sessions.ask({ tool: { id: 'x', name: 'Nope', command: 'no-such-tool-here', args: [] }, cwd: folder, prompt: 'hi' }).catch((e: unknown) => e);
    expect((missing as AiError).message).toBe('Nope is not installed on this computer.');
    const auth = await sessions.ask({ tool: { ...fake('--auth'), name: 'Gemini' }, cwd: folder, prompt: 'hi' }).catch((e: unknown) => e);
    expect((auth as AiError).code).toBe('signIn');
    expect((auth as AiError).message).toBe('Gemini is not signed in. Run “node” in a terminal once and sign in.');
    const crash = await sessions.ask({ tool: fake(), cwd: folder, prompt: 'crash' }).catch((e: unknown) => e);
    expect((crash as AiError).message).toBe('Fake stopped unexpectedly. Try again.');
    expect((crash as AiError).detail).toContain('something broke inside');
    expect(running()).toHaveLength(0);
  });
});

describe('chat', () => {
  it('streams the answer as numbered events, and ends with done', async () => {
    const { id, models, modes } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    expect(models).toBeUndefined();
    expect(modes).toBeUndefined();
    expect(sessions.events(id, 0)).toEqual({ events: [], next: 0, busy: false, closed: false });
    sessions.send(id, 'think plan hello');
    expect(sessions.events(id, 0).busy).toBe(true);
    expect(() => sessions.send(id, 'again')).toThrow('Fake is still answering');
    const events = await turn(id);
    expect(events.map((event) => event.n)).toEqual(events.map((_, index) => index + 1));
    expect(events.map((event) => event.type)).toEqual(['thought', 'plan', 'text', 'text', 'text', 'done']);
    expect(events[1]).toMatchObject({ entries: [{ content: 'Read the page', status: 'completed', priority: 'high' }, { content: 'Suggest a title', status: 'pending' }] });
    expect(said(events)).toBe('Hello, world.');
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn' });
    const after = sessions.events(id, events.length);
    expect(after).toEqual({ events: [], next: events.length, busy: false, closed: false });
    // Only what is new comes back, and a second turn counts on.
    expect(sessions.events(id, 4).events.map((event) => event.n)).toEqual([5, 6]);
    sessions.send(id, 'more');
    expect((await turn(id, after.next))[0].n).toBe(7);
  });

  it('offers the tool’s models and modes, and switches them', async () => {
    const { id, models, modes } = await sessions.open({ tool: fake('--models'), cwd: folder, readFile, model: 'large' });
    expect(models).toEqual({ current: 'large', options: [{ id: 'small', name: 'Small' }, { id: 'large', name: 'Large' }] });
    expect(modes).toEqual({ current: 'ask', options: [{ id: 'ask', name: 'Ask first' }, { id: 'auto', name: 'Do it' }] });
    expect(await sessions.choose(id, 'mode', 'auto')).toBe(true);
    expect(sessions.choices(id).modes?.current).toBe('auto');
    expect(sessions.choices(id).models?.current).toBe('large');
    expect(await sessions.choose(id, 'level', 'high')).toBe(true);
    expect(sessions.choices(id).levels?.current).toBe('high');
    sessions.send(id, 'which-model');
    expect(said(await turn(id))).toBe('model=large mode=auto level=high');
  });

  it('says what a tool offers without a chat, by its model', async () => {
    const names = async (model?: string) => (await sessions.offers({ tool: fake('--models'), cwd: folder, model })).levels?.options.map((o) => o.id);
    expect(await names()).toEqual(['low', 'high']);
    expect(await names('large')).toEqual(['low', 'high', 'max']);
    expect(await sessions.offers({ tool: fake(), cwd: folder })).toEqual({});
    await expect(sessions.offers({ tool: fake('--auth'), cwd: folder })).rejects.toThrow('is not signed in');
    expect(sessions.size).toBe(0);
  });

  it('starts with the model, the level and the mode that were chosen', async () => {
    const { id, levels } = await sessions.open({ tool: fake('--models'), cwd: folder, readFile, model: 'large', level: 'max', mode: 'auto' });
    expect(levels?.current).toBe('max');
    sessions.send(id, 'which-model');
    expect(said(await turn(id))).toBe('model=large mode=auto level=max');
  });

  it('reads through the callback, and nothing outside the folder', async () => {
    await symlink(join(outside, 'secret.txt'), join(folder, 'link.txt'));
    await symlink(outside, join(folder, 'away'));
    const asked: string[] = [];
    const { id } = await sessions.open({
      tool: fake(),
      cwd: folder,
      readFile: async (path) => {
        asked.push(path);
        return readFile(path);
      },
    });
    const read = async (path: string) => {
      const from = sessions.events(id, 0).next;
      sessions.send(id, `read:${path}`);
      return said(await turn(id, from));
    };
    expect(await read('post.md')).toContain('[read: unsaved text of the page]');
    expect(await read('missing.md')).toContain('[read refused: File not found');
    for (const path of [join(outside, 'secret.txt'), '../elsewhere/secret.txt', 'link.txt', 'away/secret.txt', '/etc/hosts']) {
      expect(await read(path)).toContain('[read refused: That file is outside the site’s folder');
    }
    expect(asked).toEqual(['post.md', 'missing.md']);
  });

  it('turns a write into a proposal, and writes nothing', async () => {
    const { id } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    sessions.send(id, 'write:post.md');
    const events = await turn(id);
    const writes = events.filter((event) => event.type === 'write');
    expect(writes).toEqual([{ n: expect.any(Number), type: 'write', applied: false, path: 'post.md', oldText: 'unsaved text of the page', newText: 'new text\n' }]);
    expect(events.filter((event) => event.type === 'tool').at(-1)).toMatchObject({ callId: 'w1', title: 'Write post.md', kind: 'edit', status: 'completed', diffs: [{ path: 'post.md', oldText: null, newText: 'new text\n' }] });
    // The tool sees its own text for the rest of the turn.
    expect(said(events)).toContain('[written, reads back: new text\n]');
    expect(existsSync(join(folder, 'post.md'))).toBe(false);

    // A new file, and one outside the folder.
    const from = sessions.events(id, 0).next;
    sessions.send(id, 'write:posts/new.md');
    expect((await turn(id, from)).find((event) => event.type === 'write')).toMatchObject({ path: 'posts/new.md', oldText: null, applied: false });
    expect(existsSync(join(folder, 'posts'))).toBe(false);
    const next = sessions.events(id, 0).next;
    sessions.send(id, `write:${join(outside, 'x.md')}`);
    const refused = await turn(id, next);
    expect(refused.some((event) => event.type === 'write')).toBe(false);
    expect(said(refused)).toContain('[write refused: That file is outside the site’s folder');
    expect(existsSync(join(outside, 'x.md'))).toBe(false);
  });

  it('reports a change the tool made itself', async () => {
    const { id } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    sessions.send(id, `diff:post.md`);
    const events = await turn(id);
    expect(events.filter((event) => event.type === 'tool').map((event) => (event.type === 'tool' ? [event.status, event.title, event.diffs?.length ?? 0] : []))).toEqual([['in_progress', 'Edit post.md', 0], ['completed', 'Edit post.md', 1]]);
    expect(events.filter((event) => event.type === 'write')).toMatchObject([{ applied: true, path: 'post.md', oldText: 'before\n', newText: 'after\n' }]);
    // A change outside the folder is none of the site's.
    const from = sessions.events(id, 0).next;
    sessions.send(id, `diff:${join(outside, 'x.md')}`);
    const other = await turn(id, from);
    expect(other.some((event) => event.type === 'write')).toBe(false);
    expect(other.filter((event) => event.type === 'tool').every((event) => event.type === 'tool' && !event.diffs)).toBe(true);
  });

  it('asks the person, and passes the answer on', async () => {
    const { id } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    const ask = async (pick: (options: string[]) => string | null) => {
      const from = sessions.events(id, 0).next;
      sessions.send(id, 'permission');
      const asked = (await turn(id, from, (event) => event.type === 'permission')).find((event) => event.type === 'permission');
      if (asked?.type !== 'permission') {
        throw new Error('No permission asked.');
      }
      expect(asked).toMatchObject({ title: 'Run “npm run build”', callId: 'p1', options: [{ id: 'yes', name: 'Allow', kind: 'allow_once' }, { id: 'always', name: 'Always allow', kind: 'allow_always' }, { id: 'no', name: 'Reject', kind: 'reject_once' }] });
      expect(sessions.events(id, asked.n).busy).toBe(true);
      expect(() => sessions.answer(id, asked.requestId, 'nonsense')).toThrow(AiError);
      sessions.answer(id, asked.requestId, pick(asked.options.map((option) => option.id)));
      expect(() => sessions.answer(id, asked.requestId, 'yes')).toThrow('already answered');
      return said(await turn(id, asked.n));
    };
    expect(await ask(() => 'yes')).toContain('[permission: yes]');
    expect(await ask(() => null)).toContain('[permission: no]');
  });

  it('cancels a turn, and the chat goes on', async () => {
    const { id } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    sessions.send(id, 'hang');
    await turn(id, 0, (event) => event.type === 'text');
    sessions.cancel(id);
    const events = await turn(id);
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'cancelled' });
    const from = sessions.events(id, 0);
    expect(from).toMatchObject({ busy: false, closed: false });
    sessions.send(id, 'hello');
    expect((await turn(id, from.next)).at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn' });
  });

  it('cancels an open question with the turn', async () => {
    const { id } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    sessions.send(id, 'permission hang');
    await turn(id, 0, (event) => event.type === 'permission');
    sessions.cancel(id);
    const events = await turn(id);
    expect(said(events)).toContain('[permission: cancelled]');
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'cancelled' });
  });

  it('closes a chat whose tool ignores the cancel', async () => {
    sessions = make({ cancelGraceMs: 200 });
    const { id } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    sessions.send(id, 'deaf');
    await turn(id, 0, (event) => event.type === 'text');
    sessions.cancel(id);
    expect((await turn(id)).at(-1)).toMatchObject({ type: 'done', stopReason: 'cancelled' });
    expect(sessions.events(id, 0).closed).toBe(true);
    expect(() => sessions.send(id, 'hello')).toThrow('This chat has ended. Start a new one.');
    await until(() => running().length === 0);
  });

  it('says so when the tool stops in the middle', async () => {
    const { id } = await sessions.open({ tool: fake(), cwd: folder, readFile });
    sessions.send(id, 'crash');
    const events = await turn(id);
    expect(events.at(-1)).toMatchObject({ type: 'error', message: 'Fake stopped unexpectedly. Try again.' });
    await until(() => sessions.events(id, 0).closed);
    expect(sessions.events(id, 0).busy).toBe(false);
  });

  it('fails to open in plain words, and leaves nothing running', async () => {
    const auth = await sessions.open({ tool: { ...fake('--auth'), name: 'Gemini' }, cwd: folder, readFile }).catch((e: unknown) => e);
    expect((auth as AiError).message).toBe('Gemini is not signed in. Run “node” in a terminal once and sign in.');
    sessions = make({ startTimeoutMs: 200 });
    const silent = await sessions.open({ tool: fake('--silent'), cwd: folder, readFile }).catch((e: unknown) => e);
    expect((silent as AiError).code).toBe('timeout');
    expect(children).toHaveLength(2);
    expect(running()).toHaveLength(0);
    expect(sessions.size).toBe(0);
  });

  it('keeps to the limit, and closes a chat that sits idle', async () => {
    sessions = make({ maxSessions: 2, idleMs: 300 });
    const first = await sessions.open({ tool: fake(), cwd: folder, readFile });
    await sessions.open({ tool: fake(), cwd: folder, readFile });
    const third = await sessions.open({ tool: fake(), cwd: folder, readFile }).catch((e: unknown) => e);
    expect((third as AiError).code).toBe('limit');
    expect(children).toHaveLength(2);
    await sessions.close(first.id);
    expect(running()).toHaveLength(1);
    expect(() => sessions.events(first.id, 0)).toThrow('This chat has ended');
    const again = await sessions.open({ tool: fake(), cwd: folder, readFile });
    // Nobody asks: both are closed, then forgotten.
    await until(() => sessions.size === 0);
    expect(sessions.events(again.id, 0).closed).toBe(true);
    await until(() => running().length === 0);
    await until(() => {
      try {
        sessions.events(again.id, 0);
        return false;
      } catch {
        return true;
      }
    });
  });

  it('leaves no process after closeAll', async () => {
    const one = await sessions.open({ tool: fake(), cwd: folder, readFile });
    const two = await sessions.open({ tool: fake('--stubborn'), cwd: folder, readFile });
    sessions.send(one.id, 'hang');
    sessions.send(two.id, 'permission');
    const asked = sessions.ask({ tool: fake(), cwd: folder, prompt: 'hang' }).catch((e: unknown) => e);
    const opening = sessions.open({ tool: fake(), cwd: folder, readFile }).catch((e: unknown) => e);
    await until(() => children.length === 4);
    expect(running()).toHaveLength(4);
    await sessions.closeAll();
    expect(running()).toHaveLength(0);
    expect(((await asked) as AiError).code).toBe('stopped');
    await opening;
    expect(sessions.size).toBe(0);
    expect(() => sessions.events(one.id, 0)).toThrow(AiError);
  });
});

describe('paths and tools', () => {
  it('knows what is inside the folder', async () => {
    await mkdir(join(folder, 'posts'));
    await symlink(outside, join(folder, 'away'));
    expect(await insideFolder(folder, join(folder, 'posts', 'a.md'))).toBe('posts/a.md');
    expect(await insideFolder(folder, 'posts/new/b.md')).toBe('posts/new/b.md');
    expect(await insideFolder(folder, 'posts/../../elsewhere/secret.txt')).toBeNull();
    expect(await insideFolder(folder, 'away/new.md')).toBeNull();
    expect(await insideFolder(folder, `${folder}-other/a.md`)).toBeNull();
    expect(await insideFolder(folder, '')).toBeNull();
  });

  it('finds the tools that are installed, without starting them', async () => {
    const bin = join(folder, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'gemini'), '#!/bin/sh\necho "9.8.7"\n', { mode: 0o755 });
    await writeFile(join(bin, 'claude'), '#!/bin/sh\necho "1.2.3 (Claude Code)"\n', { mode: 0o755 });
    await writeFile(join(bin, 'not-runnable'), 'text');
    if (process.platform === 'win32') {
      return;
    }
    // The first start of a new program can take macOS longer than the app waits for a version.
    await Promise.all(['gemini', 'claude'].map((name) => new Promise((resolve) => execFile(join(bin, name), resolve))));
    const env = { PATH: bin, HOME: join(folder, 'home') };
    expect(await findOnPath('gemini', env)).toBe(join(bin, 'gemini'));
    expect(await findOnPath('not-runnable', env)).toBeNull();
    const tools = await detectTools(env, { usualFolders: false, custom: [{ id: 'mine', name: 'Mine', command: join(bin, 'gemini'), args: ['--acp'] }, { id: 'gone', name: 'Gone', command: 'not-there-at-all', args: [] }] });
    const byId = Object.fromEntries(tools.map((tool) => [tool.id, tool]));
    expect(Object.keys(byId)).toEqual(['copilot', 'gemini', 'antigravity', 'claude', 'mine', 'gone']);
    expect(byId.mine).toEqual({ id: 'mine', name: 'Mine', command: join(bin, 'gemini'), args: ['--acp'], found: true, path: join(bin, 'gemini'), version: '9.8.7' });
    expect(byId.gone).toEqual({ id: 'gone', name: 'Gone', command: 'not-there-at-all', args: [], found: false, reason: 'Gone is not installed on this computer.' });
    expect(byId.claude).toMatchObject({ found: true, command: 'claude', speaks: 'claude', version: '1.2.3' });
    expect(byId.gemini).toEqual({ id: 'gemini', name: 'Gemini', command: 'gemini', args: ['--acp'], found: true, path: join(bin, 'gemini'), version: '9.8.7' });
    expect(byId.copilot).toEqual({ id: 'copilot', name: 'GitHub Copilot', command: 'copilot', args: ['--acp'], found: false, reason: 'GitHub Copilot is not installed on this computer.' });
  }, 20_000);
});

describe('going on with a chat from before', () => {
  const earlier = '<earlier>\nMe: hi\n</earlier>\n\n';
  const open = (tool: AiToolSpec, conversation?: string) => sessions.open({ tool, cwd: folder, readFile: async () => null, from: { conversation, earlier } });
  const answer = async (id: string, prompt: string) => {
    const from = sessions.events(id).next;
    sessions.send(id, prompt);
    await until(() => !sessions.events(id).busy);
    return sessions.events(id, from).events.map((e) => (e.type === 'text' ? e.text : '')).join('');
  };

  it('loads it when the tool can, without saying again what was said', async () => {
    sessions = make();
    const { id } = await open(fake('--load'), 's7');
    expect(sessions.events(id).events).toEqual([]);
    expect(sessions.conversation(id)).toBe('s7');
    expect(await answer(id, 'remembers earlier')).toBe('Hello, world. [earlier: nothing] [loaded: true]');
  });

  it('tells it what was said when it can not, or no longer has it, and only once', async () => {
    sessions = make();
    for (const [tool, conversation] of [[fake(), 's7'], [fake('--load'), 's404'], [fake('--load'), undefined]] as const) {
      const { id } = await open(tool, conversation);
      expect(await answer(id, 'remembers earlier')).toBe('Hello, world. [earlier: Me: hi] [loaded: false]');
      expect(await answer(id, 'earlier')).toBe('Hello, world. [earlier: nothing]');
      await sessions.close(id);
    }
  });
});
