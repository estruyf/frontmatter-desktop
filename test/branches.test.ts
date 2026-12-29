// Moving between branches, in real repositories.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { branchName, branchProblem } from '../src/core/branches';
import type { GitRules } from '../src/core/types';
import { listBranches, switchBranch } from '../src/local/branches';
import { gitState, sync } from '../src/local/git';

const made: string[] = [];
afterEach(() => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const rules: GitRules = { enabled: true, commitMessage: 'Synced', requiresCommitMessage: [], disabledBranches: [], submodule: { pull: true, push: true } };
const put = (dir: string, files: Record<string, string>) => {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
};
const identify = (dir: string) => [['user.name', 'T'], ['user.email', 't@localhost'], ['commit.gpgsign', 'false']].forEach(([k, v]) => git(dir, 'config', k, v));
const keep = (dir: string, files: Record<string, string>, message = 'x') => (put(dir, files), git(dir, 'add', '-A'), git(dir, 'commit', '-q', '-m', message));
/** A copy of a repository with a branch `side` that only exists online, and a draft of the web version. */
function place(name = 'site', files: Record<string, string> = { 'a.md': 'one\n', 'b.md': 'b\n' }) {
  const base = mkdtempSync(join(tmpdir(), 'fm-branches-'));
  made.push(base);
  const start = join(base, 'start');
  mkdirSync(start);
  git(start, 'init', '-q', '-b', 'main');
  identify(start);
  keep(start, files);
  git(start, 'checkout', '-q', '-b', 'side');
  keep(start, { 'a.md': 'side\n', 'side.md': 's\n' });
  git(start, 'branch', 'frontmatter-drafts/x-1');
  git(start, 'checkout', '-q', 'main');
  git(base, 'clone', '-q', '--bare', 'start', `${name}.git`);
  git(base, 'clone', '-q', `${name}.git`, name);
  const mine = join(base, name);
  identify(mine);
  return { base, mine, remote: join(base, `${name}.git`), read: (p: string) => readFileSync(join(mine, p), 'utf8') };
}
const to = (name: string, more = {}) => ({ path: '', name, create: false, keep: null, ...more });

describe('names of branches', () => {
  it('are made of what someone types', () => {
    expect(['Summer redesign!', 'post/Café ideas', ' /a..b.lock/ ', '--x', '!!'].map(branchName)).toEqual(['summer-redesign', 'post/cafe-ideas', 'a.b', 'x', '']);
  });
  it('can’t clash with one that is there', () => {
    expect(branchProblem('new', ['main'])).toBe('');
    for (const [name, there] of [['main', 'Main'], ['a/b', 'a'], ['a', 'a/b'], ['', 'x'], ['frontmatter-drafts/x', 'x'], ['head', 'x']]) {
      expect(branchProblem(name, [there]), name).not.toBe('');
    }
  });
});

describe('switching', () => {
  it('lists what is here and online, without drafts', async () => {
    const s = place();
    const [list] = await listBranches(s.mine);
    expect(list).toMatchObject({ path: '', current: 'main', base: 'main' });
    expect(Object.fromEntries(list.branches.map((b) => [b.name, [b.here, b.online]]))).toEqual({ main: [true, true], side: [false, true] });
  });

  it('opens one that is only online, follows it, and goes back', async () => {
    const s = place();
    const state = await switchBranch(s.mine, rules, to('side'));
    expect(state.repos[0]).toMatchObject({ branch: 'side', upstream: true, base: 'main', changes: [] });
    expect(s.read('a.md')).toBe('side\n');
    await switchBranch(s.mine, rules, to('main'));
    expect([s.read('a.md'), existsSync(join(s.mine, 'side.md'))]).toEqual(['one\n', false]);
  });

  it('takes changes along when it can, and touches nothing when it can’t', async () => {
    const s = place();
    put(s.mine, { 'b.md': 'mine\n', 'new.md': 'new\n' });
    expect((await switchBranch(s.mine, rules, to('side'))).repos[0].changes.map((c) => c.path)).toEqual(['b.md', 'new.md']);
    await switchBranch(s.mine, rules, to('main'));
    put(s.mine, { 'a.md': 'mine too\n' });
    await expect(switchBranch(s.mine, rules, to('side'))).rejects.toMatchObject({ paths: ['a.md'], message: expect.stringContaining('Nothing was switched') });
    expect([git(s.mine, 'branch', '--show-current'), s.read('a.md'), s.read('b.md'), s.read('new.md')]).toEqual(['main', 'mine too\n', 'mine\n', 'new\n']);
    // Kept there as a version instead.
    await switchBranch(s.mine, rules, to('side', { keep: 'My work' }));
    expect([s.read('a.md'), s.read('b.md')]).toEqual(['side\n', 'b\n']);
    expect(git(s.mine, 'log', '-1', '--format=%s', 'main')).toBe('My work');
    await switchBranch(s.mine, rules, to('main'));
    expect([s.read('a.md'), s.read('new.md')]).toEqual(['mine too\n', 'new\n']);
  });

  it('does not write over a new file, nor over one Git ignores', async () => {
    const s = place();
    put(s.mine, { 'side.md': 'my own\n' });
    await expect(switchBranch(s.mine, rules, to('side'))).rejects.toMatchObject({ paths: ['side.md'] });
    put(s.mine, { '.git/info/exclude': 'side.md\n' });
    await expect(switchBranch(s.mine, rules, to('side'))).rejects.toThrow();
    expect([s.read('side.md'), git(s.mine, 'branch', '--show-current')]).toEqual(['my own\n', 'main']);
  });

  it('makes one, with the changes, and publishes it next to the site', async () => {
    const s = place();
    put(s.mine, { 'a.md': 'big work\n' });
    const state = await switchBranch(s.mine, rules, to('summer', { create: true }));
    expect(state.repos[0]).toMatchObject({ branch: 'summer', upstream: false, changes: [{ path: 'a.md' }] });
    await sync(s.mine, rules, 'Work');
    expect((await gitState(s.mine)).repos[0]).toMatchObject({ upstream: true, ahead: 0 });
    expect([git(s.remote, 'show', 'summer:a.md'), git(s.remote, 'show', 'main:a.md')]).toEqual(['big work', 'one']);
    await expect(switchBranch(s.mine, rules, to('Side', { create: true }))).rejects.toThrow('Use letters');
    await expect(switchBranch(s.mine, rules, to('side', { create: true }))).rejects.toThrow('already');
    await expect(switchBranch(s.mine, rules, to('--orphan'))).rejects.toThrow('no branch');
  });

  it('keeps to the rules of the site, and does not lose versions that are on no branch', async () => {
    const s = place();
    put(s.mine, { 'b.md': 'mine\n' });
    await expect(switchBranch(s.mine, { ...rules, disabledBranches: ['main'] }, to('side', { keep: 'x' }))).rejects.toThrow('don\'t allow');
    await expect(switchBranch(s.mine, { ...rules, requiresCommitMessage: ['main'] }, to('side', { keep: ' ' }))).rejects.toThrow('Say what');
    git(s.mine, 'checkout', '-q', '--detach');
    keep(s.mine, { 'b.md': 'loose\n' });
    await expect(switchBranch(s.mine, rules, to('main'))).rejects.toThrow('on no branch');
    await switchBranch(s.mine, rules, to('saved', { create: true }));
    await switchBranch(s.mine, rules, to('main'));
    expect(git(s.mine, 'show', 'saved:b.md')).toBe('loose');
  });

  it('leaves a content folder alone, that has branches of its own', async () => {
    const content = place('content');
    const s = place();
    git(s.mine, 'submodule', 'add', '-q', '-b', 'main', content.remote, 'content');
    identify(join(s.mine, 'content'));
    git(s.mine, 'commit', '-q', '-m', 'Content');
    await switchBranch(s.mine, rules, to('work', { create: true }));
    const state = await switchBranch(s.mine, rules, { ...to('side'), path: 'content' });
    expect(state.repos.map((r) => [r.path, r.branch])).toEqual([['content', 'side'], ['', 'work']]);
    expect(s.read('content/a.md')).toBe('side\n');
    // Its changes, and where it points to, are not in the way of the site itself.
    put(s.mine, { 'content/b.md': 'written\n', 'b.md': 'x\n' });
    const back = await switchBranch(s.mine, rules, to('main', { keep: 'Kept' }));
    expect(back.repos.map((r) => r.branch)).toEqual(['side', 'main']);
    expect(s.read('content/b.md')).toBe('written\n');
    expect(git(s.mine, 'show', '--name-only', '--format=', 'work')).toBe('b.md');
    expect((await listBranches(s.mine)).map((l) => l.path)).toEqual(['', 'content']);
  });
});
