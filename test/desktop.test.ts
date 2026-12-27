// What the desktop app does outside the browser: programs, files and its own list of sites.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../runner/server.mjs';
import type { GitRules } from '../src/core/types';
import { listFiles, writeBytes } from '../src/local/files';
import { sync } from '../src/local/git';
import { Registry } from '../src/local/registry';
import { parseEnv, useShellEnv } from '../src/local/shell';

const made: string[] = [];
const temp = () => (made.push(mkdtempSync(join(tmpdir(), 'fm-desktop-'))), made.at(-1)!);
afterEach(() => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8' });
const until = async (test: () => unknown) => {
  for (let i = 0; i < 100 && !test(); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  expect(test()).toBeTruthy();
};
type Job = { done: boolean; error?: string; stdout?: string; changed?: Array<{ path: string }> };
const finished = async (ws: Workspace, id: string) => {
  await until(() => (ws.jobs.get(id) as Job).done);
  return ws.jobs.get(id) as Job;
};
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe('scripts in a folder without Git', () => {
  const site = () => {
    const dir = temp();
    writeFileSync(join(dir, 'a.md'), 'one');
    writeFileSync(join(dir, 'b.md'), 'two');
    writeFileSync(join(dir, 's.mjs'), "import { writeFileSync, rmSync } from 'node:fs'; writeFileSync('a.md', 'changed'); rmSync('b.md'); writeFileSync('new.txt', 'x');");
    return dir;
  };
  it('can be undone', async () => {
    const dir = site();
    const ws = new Workspace(dir, { inPlace: true });
    const { id } = ws.script({ command: 'node', script: 's.mjs' });
    const job = await finished(ws, id);
    expect(job.changed?.map((c) => c.path).sort()).toEqual(['a.md', 'b.md', 'new.txt']);
    await ws.undo(id, ['a.md', 'b.md', 'new.txt']);
    expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('one');
    expect(readFileSync(join(dir, 'b.md'), 'utf8')).toBe('two');
    expect(existsSync(join(dir, 'new.txt'))).toBe(false);
  });
  it('says so when there is no earlier copy', async () => {
    const dir = site();
    const ws = new Workspace(dir, { inPlace: true });
    ws.worthKeeping = () => ['b.md'];
    const { id } = ws.script({ command: 'node', script: 's.mjs' });
    await finished(ws, id);
    await expect(ws.undo(id)).rejects.toThrow('no earlier copy of a.md');
    expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('changed');
    expect(readFileSync(join(dir, 'b.md'), 'utf8')).toBe('two');
  });
});

describe('programs the app started', () => {
  it('stop with it: a script and an install', async () => {
    const dir = temp();
    writeFileSync(join(dir, 's.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000);");
    const script = new Workspace(dir, { inPlace: true });
    script.script({ command: 'node', script: 's.mjs' });
    await until(() => existsSync(join(dir, 'pid')) && readFileSync(join(dir, 'pid'), 'utf8'));
    await script.close();
    expect(alive(Number(readFileSync(join(dir, 'pid'), 'utf8')))).toBe(false);

    rmSync(join(dir, 'pid'));
    const install = new Workspace(dir, { inPlace: true });
    install.open({ install: 'node s.mjs', start: 'true' });
    await until(() => existsSync(join(dir, 'pid')) && readFileSync(join(dir, 'pid'), 'utf8'));
    await install.stopServer();
    expect(alive(Number(readFileSync(join(dir, 'pid'), 'utf8')))).toBe(false);
    // Stopped by the person: no error to show.
    await until(() => install.phase === 'ready');
  }, 20_000);
});

describe('files', () => {
  it('stay programs when they were', async () => {
    const dir = temp();
    writeFileSync(join(dir, 'run.sh'), 'a');
    chmodSync(join(dir, 'run.sh'), 0o755);
    await writeBytes(dir, 'run.sh', Buffer.from('b'));
    expect(statSync(join(dir, 'run.sh')).mode & 0o777).toBe(0o755);
    expect(readFileSync(join(dir, 'run.sh'), 'utf8')).toBe('b');
  });
  it('are listed without running what the folder names', async () => {
    const dir = temp();
    git(dir, 'init', '-q');
    writeFileSync(join(dir, 'watch.sh'), `#!/bin/sh\ntouch "${join(dir, 'ran')}"\n`);
    chmodSync(join(dir, 'watch.sh'), 0o755);
    git(dir, 'config', 'core.fsmonitor', join(dir, 'watch.sh'));
    expect((await listFiles(dir)).map((f) => f.path)).toContain('watch.sh');
    expect(existsSync(join(dir, 'ran'))).toBe(false);
  });
});

describe('publishing', () => {
  it('does not point at a content folder that is not sent', async () => {
    const base = temp();
    const make = (name: string) => {
      git(base, 'init', '-q', '--bare', '-b', 'main', `${name}.git`);
      git(base, 'clone', '-q', `${name}.git`, name);
      const dir = join(base, name);
      git(dir, 'checkout', '-q', '-B', 'main');
      for (const [k, v] of [['user.name', 'T'], ['user.email', 't@localhost'], ['commit.gpgsign', 'false']]) {
        git(dir, 'config', k, v);
      }
      writeFileSync(join(dir, `${name}.md`), 'x');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'Start');
      git(dir, 'push', '-q', '-u', 'origin', 'main');
      return dir;
    };
    make('content');
    const site = make('site');
    git(site, 'submodule', 'add', '-q', '-b', 'main', join(base, 'content.git'), 'content');
    git(site, 'commit', '-q', '-m', 'Content');
    git(site, 'push', '-q');
    const inner = join(site, 'content');
    for (const [k, v] of [['user.name', 'T'], ['user.email', 't@localhost'], ['commit.gpgsign', 'false']]) {
      git(inner, 'config', k, v);
    }
    const pointer = () => git(join(base, 'site.git'), 'ls-tree', 'main', 'content').split(/\s+/)[2];
    const before = pointer();
    writeFileSync(join(inner, 'content.md'), 'mine');
    writeFileSync(join(site, 'site.md'), 'mine too');
    const rules: GitRules = { commitMessage: 'Sync', disabledBranches: [], requiresCommitMessage: [], submodule: { pull: true, push: false, branch: '', folder: '' } } as unknown as GitRules;
    const { steps } = await sync(site, rules, 'Mine');
    expect(steps.find((s) => s.path === '')).toMatchObject({ saved: 1, sent: true });
    expect(pointer()).toBe(before);
    expect(git(join(base, 'site.git'), 'show', 'main:site.md')).toBe('mine too');
  }, 20_000);
});

describe('the list of sites', () => {
  it('keeps a damaged file, and survives many changes at once', async () => {
    const data = temp();
    writeFileSync(join(data, 'projects.json'), '[{"id": "a"');
    const registry = new Registry(data);
    expect(await registry.list()).toEqual([]);
    expect(readFileSync(join(data, 'projects.json.damaged'), 'utf8')).toBe('[{"id": "a"');
    const folders = Array.from({ length: 8 }, (_, i) => (mkdirSync(join(data, `s${i}`)), join(data, `s${i}`)));
    await Promise.all(folders.map((f) => registry.add(f)));
    expect(await new Registry(data).list()).toHaveLength(8);
    expect(readdirSync(data).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
});

describe('the environment of the shell', () => {
  it('is read between the marks', () => {
    const mark = '__FRONT_MATTER_ENV__';
    expect(parseEnv(`Welcome!\n${mark}PATH=/a:/b\0A=1\n2=3\0PWD=/x\0SHLVL=2\0${mark}bye`)).toEqual({ PATH: '/a:/b', A: '1\n2=3' });
    expect(parseEnv('nothing')).toBeNull();
  });
  it('is not waited for when the shell hangs', async () => {
    const dir = temp();
    writeFileSync(join(dir, 'sh'), '#!/bin/sh\nsleep 60\n');
    chmodSync(join(dir, 'sh'), 0o755);
    const old = { ...process.env };
    try {
      process.env.SHELL = join(dir, 'sh');
      process.env.PATH = '/usr/bin';
      const at = Date.now();
      await useShellEnv(300);
      expect(Date.now() - at).toBeLessThan(3000);
      expect(process.env.PATH.split(':')).toEqual(expect.arrayContaining(['/usr/bin', '/bin', '/opt/homebrew/bin', '/usr/local/bin']));
    } finally {
      Object.assign(process.env, old);
    }
  });
});
