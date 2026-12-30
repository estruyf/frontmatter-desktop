// Combining in real repositories: one to publish to, a copy here, and one of someone else.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitRules, Settled } from '../src/core/types';
import { applyCombine, lookCombine } from '../src/local/combine';
import { GitError, pull, sync } from '../src/local/git';

const made: string[] = [];
afterEach(() => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const rules: GitRules = { enabled: true, commitMessage: 'Synced', requiresCommitMessage: [], disabledBranches: [], submodule: { pull: true, push: true } };
const put = (dir: string, files: Record<string, string | Buffer | null>) => {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    if (text === null) {
      rmSync(join(dir, p));
    } else {
      writeFileSync(join(dir, p), text);
    }
  }
};
const identify = (dir: string) => [['user.name', 'T'], ['user.email', 't@localhost'], ['commit.gpgsign', 'false']].forEach(([k, v]) => git(dir, 'config', k, v));
const keep = (dir: string, files: Record<string, string | Buffer | null>, message = 'x') => (put(dir, files), git(dir, 'add', '-A'), git(dir, 'commit', '-q', '-m', message));

function place(name: string, files: Record<string, string | Buffer>, base = mkdtempSync(join(tmpdir(), 'fm-combine-'))) {
  if (!made.includes(base)) {
    made.push(base);
  }
  git(base, 'init', '-q', '--bare', '-b', 'main', `${name}.git`);
  const clone = (as: string) => (git(base, 'clone', '-q', `${name}.git`, as), identify(join(base, as)), join(base, as));
  const mine = clone(name);
  git(mine, 'checkout', '-q', '-B', 'main');
  keep(mine, files, 'Start');
  git(mine, 'push', '-q', '-u', 'origin', 'main');
  const other = clone(`${name}-other`);
  return { base, mine, other, remote: join(base, `${name}.git`), publish: (change: Record<string, string | Buffer | null>) => (keep(other, change, 'Theirs'), git(other, 'push', '-q')), read: (p: string) => readFileSync(join(mine, p), 'utf8') };
}
const all = (state: { files: Array<{ path: string }> }, answer: { text: string } | { keep: 'mine' | 'theirs' }): Settled[] => state.files.map((f) => ({ path: f.path, ...answer }));
const status = (dir: string) => git(dir, 'status', '--porcelain').trim();

describe('combining what was changed here and elsewhere', () => {
  it('changes in no version yet stay that, on top of theirs', async () => {
    const s = place('site', { 'a.md': 'one\n', 'b.md': 'b\n', 'c.md': 'c\n' });
    put(s.mine, { 'a.md': 'mine\n', 'c.md': 'c, unrelated\n', 'new.md': 'mine new\n' });
    s.publish({ 'a.md': 'theirs\n', 'b.md': 'b2\n', 'new.md': 'their new\n' });
    await expect(pull(s.mine, rules)).rejects.toMatchObject({ clash: true });
    const state = await lookCombine(s.mine, rules);
    expect(state.files).toMatchObject([{ path: 'a.md', before: 'one\n', mine: 'mine\n', theirs: 'theirs\n', by: { name: 'T' } }, { path: 'new.md', before: null, mine: 'mine new\n', theirs: 'their new\n' }]);
    expect(s.read('a.md')).toBe('mine\n');
    await applyCombine(s.mine, rules, state.key, [{ path: 'a.md', text: 'both\n' }, { path: 'new.md', keep: 'mine' }]);
    expect([s.read('a.md'), s.read('b.md'), s.read('c.md'), s.read('new.md')]).toEqual(['both\n', 'b2\n', 'c, unrelated\n', 'mine new\n']);
    expect(git(s.mine, 'rev-parse', 'HEAD')).toBe(git(s.remote, 'rev-parse', 'main'));
    expect(status(s.mine)).toBe('M a.md\n M c.md\n M new.md');
    expect(existsSync(join(s.mine, '.git/front-matter-before-combining'))).toBe(false);
  });

  it('a version kept here gets one after it with both, and can be published, also when others go on', async () => {
    const s = place('site', { 'a.md': 'one\n', 'b.md': 'b\n', 'gone.md': 'g\n', 'left.md': 'l\n', 'pic.png': Buffer.from([0, 1, 2]), 'loose.md': 'x\n' });
    put(s.mine, { 'a.md': 'mine\n', 'gone.md': null, 'left.md': 'mine l\n', 'pic.png': Buffer.from([0, 255, 3]) });
    s.publish({ 'a.md': 'theirs\n', 'gone.md': 'g2\n', 'left.md': null, 'pic.png': Buffer.from([0, 254, 4]), 'loose.md': 'y\n' });
    await expect(sync(s.mine, rules, 'Mine')).rejects.toMatchObject({ clash: true });
    put(s.mine, { 'loose.md': 'mine loose\n', 'a.md': 'mine, and more\n' });
    const state = await lookCombine(s.mine, rules);
    expect(Object.fromEntries(state.files.map((f) => [f.path, [f.mine, f.theirs, f.unreadable]]))).toEqual({
      'a.md': ['mine, and more\n', 'theirs\n', undefined], 'gone.md': [null, 'g2\n', undefined], 'left.md': ['mine l\n', null, undefined], 'pic.png': [null, null, 'binary'], 'loose.md': ['mine loose\n', 'y\n', undefined],
    });
    await applyCombine(s.mine, rules, state.key, [{ path: 'a.md', text: 'both\n' }, { path: 'gone.md', keep: 'mine' }, { path: 'left.md', keep: 'theirs' }, { path: 'pic.png', keep: 'theirs' }, { path: 'loose.md', text: 'loose both\n' }]);
    expect(s.read('a.md')).toBe('both\n');
    expect([existsSync(join(s.mine, 'gone.md')), existsSync(join(s.mine, 'left.md'))]).toEqual([false, false]);
    expect([...readFileSync(join(s.mine, 'pic.png'))]).toEqual([0, 254, 4]);
    expect(status(s.mine)).toBe('M loose.md');
    // Others publish something else before this is sent: nothing is asked again.
    git(s.other, 'pull', '-q');
    s.publish({ 'b.md': 'b3\n' });
    const { state: after } = await sync(s.mine, rules, 'More');
    expect(after.repos[0]).toMatchObject({ ahead: 0, behind: 0, changes: [] });
    expect(git(s.remote, 'show', 'main:a.md')).toBe('both\n');
    expect(git(s.remote, 'show', 'main:loose.md')).toBe('loose both\n');
    expect(git(s.remote, 'show', 'main:b.md')).toBe('b3\n');
  });

  it('puts everything back when Git does not take it, or something changed meanwhile', async () => {
    const s = place('site', { 'a.md': 'one\n', 'b.md': 'b\n' });
    put(s.mine, { 'a.md': 'mine\n' });
    s.publish({ 'a.md': 'theirs\n', 'b.md': 'their b\n' });
    await expect(sync(s.mine, rules, 'Mine')).rejects.toThrow(GitError);
    put(s.mine, { 'b.md': 'my b\n', 'fresh.md': 'f\n' });
    const head = git(s.mine, 'rev-parse', 'HEAD');
    const state = await lookCombine(s.mine, rules);
    put(s.mine, { 'b.md': 'my b, later\n' });
    await expect(applyCombine(s.mine, rules, state.key, all(state, { keep: 'mine' }))).rejects.toMatchObject({ clash: true });
    writeFileSync(join(s.mine, '.git/hooks/pre-commit'), '#!/bin/sh\necho no >&2\nexit 1\n', { mode: 0o755 });
    const again = await lookCombine(s.mine, rules);
    await expect(applyCombine(s.mine, rules, again.key, all(again, { text: 'x\n' }))).rejects.toThrow(/could not keep/);
    expect(git(s.mine, 'rev-parse', 'HEAD')).toBe(head);
    expect([s.read('a.md'), s.read('b.md'), s.read('fresh.md')]).toEqual(['mine\n', 'my b, later\n', 'f\n']);
    expect(status(s.mine)).toBe('M b.md\n?? fresh.md');
  });

  it('works for a content folder, and lets the site point at the result', async () => {
    const content = place('content', { 'a.md': 'one\n' });
    const site = place('site', { 'site.md': 's\n' }, content.base);
    git(site.mine, 'submodule', 'add', '-q', '-b', 'main', content.remote, 'content');
    identify(join(site.mine, 'content'));
    keep(site.mine, {}, 'Content');
    git(site.mine, 'push', '-q');
    git(site.other, 'pull', '-q');
    git(site.other, 'submodule', 'update', '-q', '--init');
    identify(join(site.other, 'content'));
    git(join(site.other, 'content'), 'checkout', '-q', 'main');
    keep(join(site.other, 'content'), { 'a.md': 'theirs\n' });
    git(join(site.other, 'content'), 'push', '-q');
    site.publish({});
    // Mine is in a version of both, as when publishing stopped halfway.
    keep(join(site.mine, 'content'), { 'a.md': 'mine\n' });
    keep(site.mine, {}, 'Mine');
    await expect(sync(site.mine, rules, 'Mine')).rejects.toMatchObject({ clash: true, paths: ['content/a.md'] });
    const state = await lookCombine(site.mine, rules);
    expect(state).toMatchObject({ files: [{ path: 'content/a.md' }], folders: ['content'] });
    await applyCombine(site.mine, rules, state.key, [{ path: 'content/a.md', text: 'both\n' }]);
    const { state: after } = await sync(site.mine, rules, 'Done');
    expect(after.repos.every((r) => r.ahead === 0 && r.behind === 0 && r.changes.length === 0)).toBe(true);
    const pointer = git(site.remote, 'ls-tree', 'main', 'content').split(/\s+/)[2];
    expect(git(content.remote, 'show', `${pointer}:a.md`)).toBe('both\n');
  });
});
