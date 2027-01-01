import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { type AiEvent, AiSessions } from '../../src/local/ai/sessions';
import type { AiToolSpec } from '../../src/local/ai/tools';

const FAKE = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url));
const claude = (...flags: string[]): AiToolSpec => ({ id: 'claude', name: 'Claude Code', command: process.execPath, args: [FAKE, ...flags], speaks: 'claude' });
let cwd = '';
let sessions: AiSessions;
beforeEach(async () => {
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'fm-claude-')));
  sessions = new AiSessions({ killGraceMs: 300 });
});
afterEach(async () => {
  await sessions.closeAll();
  await rm(cwd, { recursive: true, force: true });
});

const open = (tool = claude(), model?: string) => sessions.open({ tool, cwd, model, readFile: async (path) => (path === 'post.md' ? 'one two two' : null) });
/** Sends a message and waits for the end of the answer. */
async function turn(id: string, prompt: string, seen?: (events: AiEvent[]) => void): Promise<AiEvent[]> {
  const from = sessions.events(id).next;
  sessions.send(id, prompt);
  for (;;) {
    const { events, busy } = sessions.events(id, from);
    seen?.(events);
    if (!busy) {
      return events;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}
const said = (events: AiEvent[]) => events.map((e) => (e.type === 'text' ? e.text : '')).join('');

it('answers a question with no tool at all, and keeps nothing', async () => {
  const { text } = await sessions.ask({ tool: claude(), cwd, prompt: 'args', model: 'haiku' });
  const args = JSON.parse(text) as string[];
  expect(args).toEqual(expect.arrayContaining(['--tools=', '--restricted', '--strict-mcp-config', '--no-session-persistence', '--model=haiku']));
  expect(args.join(' ')).not.toMatch(/mcp-config=|dangerously|bypass/);
});

it('gives the text of the editor, and turns an edit into a proposal', async () => {
  const { id } = await open();
  expect(said(await turn(id, 'read post.md'))).toBe('[one two two]');
  const events = await turn(id, 'edit post.md: one => 1');
  expect(events.filter((e) => e.type === 'write')).toMatchObject([{ applied: false, path: 'post.md', oldText: 'one two two', newText: '1 two two' }]);
  expect(events.filter((e) => e.type === 'tool')).toMatchObject([{ title: 'Propose a change to post.md', status: 'in_progress' }, { status: 'completed' }]);
  expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn' });
  expect(said(await turn(id, 'edit post.md: two => 2'))).toMatch(/more than once/);
  expect(said(await turn(id, 'read ../secret.md'))).toMatch(/outside the site/);
  expect(existsSync(join(cwd, 'post.md'))).toBe(false);
});

it('goes on with the same conversation, with the model that was chosen, and leaves no key behind', async () => {
  const { id, models } = await open(claude(), 'my-model');
  expect(models?.current).toBe('my-model');
  await turn(id, 'count');
  expect(said(await turn(id, 'count'))).toBe('message 2');
  await sessions.choose(id, 'model', 'opus');
  await sessions.choose(id, 'level', 'high');
  await sessions.choose(id, 'mode', 'plan');
  const args = JSON.parse(said(await turn(id, 'args'))) as string[];
  expect(args).toEqual(expect.arrayContaining(['--tools=Glob,Grep', '--allowedTools=mcp__frontmatter__read_file', '--permission-prompts=none', '--model=opus', '--effort=high']));
  const config = args.find((a) => a.startsWith('--mcp-config='))!.slice(13);
  expect(existsSync(config)).toBe(true);
  await sessions.close(id);
  expect(existsSync(config)).toBe(false);
});

it('stops when asked, and can go on after', async () => {
  const { id } = await open();
  let asked = false;
  const events = await turn(id, 'hang', (e) => {
    if (!asked && said(e) === 'busy') {
      asked = true;
      sessions.cancel(id);
    }
  });
  expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'cancelled' });
  expect(said(await turn(id, 'count'))).toBe('message 2');
});

it('says what to do when it is signed out or too old', async () => {
  await expect(sessions.ask({ tool: claude('--signed-out'), cwd, prompt: 'x' })).rejects.toMatchObject({ code: 'signIn' });
  await expect(sessions.ask({ tool: claude('--old'), cwd, prompt: 'x' })).rejects.toThrow(/too old/);
});

it('goes on with a conversation from before, and is told what was said when that is gone', async () => {
  const first = await open();
  await turn(first.id, 'count');
  const conversation = sessions.conversation(first.id)!;
  expect(conversation).toMatch(/^[\w-]{36}$/);
  await sessions.close(first.id);
  expect(sessions.conversation(first.id)).toBeUndefined();
  const again = (name: string) => sessions.open({ tool: claude(), cwd, readFile: async () => null, from: { conversation: name, earlier: 'EARLIER\n' } });
  const second = await again(conversation);
  expect(said(await turn(second.id, 'count'))).toBe('message 2');
  // Claude Code cleans up after a while: then it is a new conversation, without an error.
  const gone = await again('00000000-0000-4000-8000-000000000000');
  const events = await turn(gone.id, 'count');
  expect(said(events)).toBe('message 1');
  expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'end_turn' });
  expect(sessions.conversation(gone.id)).not.toBe('00000000-0000-4000-8000-000000000000');
  expect(said(await turn(gone.id, 'count'))).toBe('message 2');
});
