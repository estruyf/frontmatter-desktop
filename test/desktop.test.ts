// What the desktop app does outside the browser: programs, files and its own list of sites.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../runner/server.mjs';
import type { GitRules } from '../src/core/types';
import { listFiles, writeBytes } from '../src/local/files';
import { changeOf, gitState, history, sync, undoChange, versionAt } from '../src/local/git';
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

describe('versions of a file', () => {
  const RULES = { commitMessage: 'Sync', disabledBranches: [], requiresCommitMessage: [], submodule: { pull: true, push: true, branch: '', folder: '' } } as unknown as GitRules;
  /** A site with a content folder of its own, both with somewhere to publish to. */
  const make = () => {
    const base = temp();
    const identify = (dir: string) => [['user.name', 'T'], ['user.email', 't@localhost'], ['commit.gpgsign', 'false']].forEach(([k, v]) => git(dir, 'config', k, v));
    for (const name of ['content', 'site']) {
      git(base, 'init', '-q', '--bare', '-b', 'main', `${name}.git`);
      git(base, 'clone', '-q', `${name}.git`, name);
      const dir = join(base, name);
      git(dir, 'checkout', '-q', '-B', 'main');
      identify(dir);
      for (const file of ['one.md', 'two.md']) {
        writeFileSync(join(dir, file), `First ${file}\n`);
      }
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'Start');
      git(dir, 'push', '-q', '-u', 'origin', 'main');
    }
    const site = join(base, 'site');
    git(site, 'submodule', 'add', '-q', '-b', 'main', join(base, 'content.git'), 'posts');
    identify(join(site, 'posts'));
    git(site, 'commit', '-q', '-m', 'Posts');
    git(site, 'push', '-q');
    const others = (repo: string, file: string, text: string) => {
      const copy = join(base, `other-${Math.random()}`);
      git(base, 'clone', '-q', `${repo}.git`, copy);
      writeFileSync(join(copy, file), text);
      git(copy, 'add', '-A');
      git(copy, 'commit', '-q', '-m', 'Theirs');
      git(copy, 'push', '-q');
    };
    return { base, site, others, published: (repo: string, file: string) => git(join(base, `${repo}.git`), 'show', `main:${file}`), head: (repo: string) => git(join(base, `${repo}.git`), 'rev-parse', 'main') };
  };

  it('are found from before it was renamed, also in a submodule', async () => {
    const { site } = make();
    for (const [dir, at] of [[site, ''], [join(site, 'posts'), 'posts/']]) {
      git(dir, 'mv', 'one.md', 'näme [1] *.md');
      git(dir, 'commit', '-q', '-m', 'Renamed');
      writeFileSync(join(dir, 'näme [1] *.md'), 'Second\n');
      git(dir, 'commit', '-q', '-am', 'Wrote more');
      const path = `${at}näme [1] *.md`;
      const { versions } = await history(site, path);
      expect(versions.map((v) => [v.message, v.path])).toEqual([['Wrote more', path], ['Renamed', path], ['Start', `${at}one.md`]]);
      expect(versions[0].author).toBe('T');
      expect(await versionAt(site, versions[2].path, versions[2].commit)).toBe('First one.md\n');
      expect(await versionAt(site, path, versions[0].commit)).toBe('Second\n');
      expect(await versionAt(site, path, '--help')).toBeNull();
    }
    expect((await history(site, 'never.md')).versions).toEqual([]);
    expect(await history(temp(), 'a.md')).toEqual({ git: false, versions: [] });
  }, 20_000);

  it('are compared only for files that changed, and can be put back', async () => {
    const { site } = make();
    writeFileSync(join(site, '.gitignore'), '.env\n');
    writeFileSync(join(site, '.env'), 'SECRET=1');
    writeFileSync(join(site, 'one.md'), 'Mine\n');
    writeFileSync(join(site, 'posts/one.md'), 'Mine\n');
    writeFileSync(join(site, 'new.bin'), Buffer.from([0, 1, 2]));
    rmSync(join(site, 'two.md'));
    expect(await changeOf(site, 'one.md')).toEqual({ state: 'changed', before: 'First one.md\n', after: 'Mine\n' });
    expect(await changeOf(site, 'posts/one.md')).toEqual({ state: 'changed', before: 'First one.md\n', after: 'Mine\n' });
    expect(await changeOf(site, 'two.md')).toEqual({ state: 'deleted', before: 'First two.md\n', after: null });
    expect(await changeOf(site, 'new.bin')).toMatchObject({ state: 'new', unreadable: 'binary' });
    for (const other of ['.env', '../content/one.md', 'posts/two.md', '.git/config', '*']) {
      expect(await changeOf(site, other)).toBeNull();
    }
    for (const path of ['one.md', 'two.md', 'posts/one.md']) {
      await undoChange(site, path);
      expect(readFileSync(join(site, path), 'utf8')).toBe(`First ${path.slice(-6)}\n`);
    }
    await expect(undoChange(site, 'new.bin')).rejects.toThrow(/no earlier version/);
    expect(existsSync(join(site, 'new.bin'))).toBe(true);
    expect((await gitState(site)).repos.flatMap((r) => r.changes.map((c) => c.path)).sort()).toEqual(['.gitignore', 'new.bin']);
  }, 20_000);

  it('are kept only of the files that were chosen', async () => {
    const { site, others, published } = make();
    writeFileSync(join(site, 'one.md'), 'Mine\n');
    writeFileSync(join(site, 'two.md'), 'Not yet\n');
    writeFileSync(join(site, 'later.md'), 'Not yet\n');
    writeFileSync(join(site, 'posts/one.md'), 'Mine\n');
    writeFileSync(join(site, 'posts/two.md'), 'Not yet\n');
    others('site', 'theirs.md', 'Theirs\n');
    const { steps } = await sync(site, RULES, 'Some', ['one.md', 'posts/one.md']);
    expect(steps.map((s) => [s.path, s.saved, s.received, s.sent])).toEqual([['posts', 1, 0, true], ['', 2, 1, true]]);
    expect([published('site', 'one.md'), published('site', 'two.md'), published('content', 'one.md'), published('content', 'two.md')]).toEqual(['Mine\n', 'First two.md\n', 'Mine\n', 'First two.md\n']);
    expect(() => published('site', 'later.md')).toThrow();
    expect(readFileSync(join(site, 'two.md'), 'utf8') + readFileSync(join(site, 'later.md'), 'utf8') + readFileSync(join(site, 'posts/two.md'), 'utf8')).toBe('Not yet\n'.repeat(3));
    expect(existsSync(join(site, 'theirs.md'))).toBe(true);
    expect(git(site, 'stash', 'list')).toBe('');
    // Nothing chosen: no version is made, and that is not a problem.
    expect((await sync(site, RULES, 'None', [])).steps.every((s) => s.saved === 0 && !s.sent)).toBe(true);
  }, 20_000);

  it('are not made when others changed a file that is left out', async () => {
    const { site, others, head } = make();
    writeFileSync(join(site, 'one.md'), 'Mine\n');
    writeFileSync(join(site, 'later.md'), 'Not yet\n');
    writeFileSync(join(site, 'posts/one.md'), 'Mine\n');
    others('site', 'later.md', 'Theirs\n');
    const [before, theirs] = [git(site, 'rev-parse', 'HEAD'), [head('site'), head('content')]];
    await expect(sync(site, RULES, 'Some', ['one.md', 'posts/one.md'])).rejects.toMatchObject({ paths: ['later.md'] });
    expect(git(site, 'rev-parse', 'HEAD')).toBe(before);
    expect([head('site'), head('content')]).toEqual(theirs);
    expect(readFileSync(join(site, 'later.md'), 'utf8')).toBe('Not yet\n');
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
