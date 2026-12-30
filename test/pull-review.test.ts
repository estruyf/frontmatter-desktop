// Sending changes for review, in real repositories with a stand-in for GitHub.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { asOne, compareUrl, gitHubRepo, holdOf, mergeWay, readPull, readReview, readReviewId, reviewBranch, reviewId, type ReviewPart, reviewTitle } from '../src/core/review';
import type { GitRules } from '../src/core/types';
import { gitState, sync } from '../src/local/git';
import { checkReview, leaveReview, pointToContent, reviewState, sendForReview } from '../src/local/review';
import { answerReview, headToRun, listReviews, mergeReview, reviewAsset, reviewDetail, reviewFile } from '../src/local/reviews';
import { checkoutAll, checkoutInto, furnish } from '../src/local/reviewSite';
import { fakeGitHub, fakeGitHubs } from './e2e/github.mjs';

const made: string[] = [];
afterEach(() => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const rules: GitRules = { enabled: true, commitMessage: 'Synced', requiresCommitMessage: [], disabledBranches: ['main'], submodule: { pull: true, push: true }, review: true };

function place() {
  const base = mkdtempSync(join(tmpdir(), 'fm-review-'));
  made.push(base);
  const [site, remote] = [join(base, 'site'), join(base, 'site.git')];
  mkdirSync(site);
  git(site, 'init', '-q', '-b', 'main');
  [['user.name', 'T'], ['user.email', 't@localhost'], ['commit.gpgsign', 'false']].forEach(([k, v]) => git(site, 'config', k, v));
  const put = (path: string, text: string) => writeFileSync(join(site, path), text);
  put('a.md', 'one\n');
  put('b.md', 'b\n');
  git(site, 'add', '-A');
  git(site, 'commit', '-q', '-m', 'Start');
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(site, 'remote', 'add', 'origin', remote);
  git(site, 'push', '-q', '-u', 'origin', 'main');
  const hub = fakeGitHub(join(base, 'hub'), remote, site);
  return { base, site, remote, put, hub, tools: { env: hub.env }, read: (p: string) => readFileSync(join(site, p), 'utf8'), on: () => git(site, 'branch', '--show-current') };
}

describe('names and addresses', () => {
  it('knows a repository at GitHub, and nothing else', () => {
    for (const a of ['https://github.com/acme/my.site.git', 'https://me@github.com/acme/my.site', 'git@github.com:acme/my.site.git', 'ssh://git@github.com/acme/my.site.git', 'ssh://git@ssh.github.com:443/acme/my.site.git', 'https://github.com/acme/my.site/\n']) {
      expect(gitHubRepo(a), a).toBe('acme/my.site');
    }
    for (const a of ['', '/tmp/github.com/acme/site', 'https://gitlab.com/acme/site.git', 'https://github.com.evil.example/acme/site', 'https://evil.example/github.com/acme/site']) {
      expect(gitHubRepo(a), a).toBeNull();
    }
  });
  it('gives a branch a free name', () => {
    expect(reviewBranch('Summer hours / 2027!', [])).toBe('review/summer-hours-2027');
    expect(reviewBranch('Summer', ['review/summer', 'review/Summer-2'])).toBe('review/summer-3');
    expect(reviewBranch('Summer', ['review'])).toBe('review-summer');
    expect(reviewBranch('夏', [])).toMatch(/^review\/./);
  });
  it('makes a title and an address', () => {
    expect(reviewTitle([{ name: 'Loaf', state: 'new' }])).toBe('Add “Loaf”');
    expect(reviewTitle([{ name: 'Loaf', state: 'changed' }, { name: 'x.png', state: 'new' }, { name: 'y', state: 'new' }])).toBe('Change “Loaf” and 2 more');
    expect(compareUrl('acme/site', 'main', 'review/a b', 'T&x')).toBe('https://github.com/acme/site/compare/main...review/a%20b?expand=1&title=T%26x');
  });
  it('says what people and checks think', () => {
    const by = (login: string, state: string) => ({ author: { login }, state });
    expect(readPull({ state: 'OPEN', latestReviews: [by('ann', 'APPROVED')], reviewDecision: '' })).toMatchObject({ answer: 'approved', by: ['ann'], checks: null });
    // GitHub wants more than one here.
    expect(readPull({ state: 'OPEN', latestReviews: [by('ann', 'APPROVED')], reviewDecision: 'REVIEW_REQUIRED' }).answer).toBe('waiting');
    expect(readPull({ state: 'OPEN', latestReviews: [by('ann', 'APPROVED'), by('bo', 'CHANGES_REQUESTED')] })).toMatchObject({ answer: 'changes', by: ['bo'] });
    const checks = (...list: object[]) => readPull({ statusCheckRollup: list }).checks;
    expect(checks({ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'SKIPPED' })).toBe('passing');
    expect(checks({ status: 'IN_PROGRESS', conclusion: '' }, { state: 'SUCCESS' })).toBe('running');
    expect(checks({ status: 'IN_PROGRESS', conclusion: '' }, { state: 'FAILURE' })).toBe('failing');
  });
});

describe('a review', () => {
  it('goes from the main branch to a review, gets more, and comes back when it is in', async () => {
    const t = place();
    // Kept here before, and never sent.
    t.put('b.md', 'older\n');
    git(t.site, 'commit', '-qam', 'Older');
    t.put('a.md', 'two\n');
    t.put('later.md', 'not yet\n');
    await expect(checkReview(t.site, rules)).rejects.toThrow(/reviewed first/);
    expect(await reviewState(t.site, rules, t.tools)).toMatchObject({ possible: true, on: true, base: 'main', branch: 'main', pull: null, link: '' });
    const sent = await sendForReview(t.site, rules, { title: 'New loaf', text: 'Look at the times.', only: ['a.md'] }, t.tools);
    expect(sent.review.pull).toMatchObject({ number: 11, title: 'New loaf', state: 'open', answer: 'waiting' });
    expect(t.hub.read()[0]).toMatchObject({ base: 'main', branch: 'review/new-loaf', body: 'Look at the times.' });
    expect(t.on()).toBe('review/new-loaf');
    expect(git(t.remote, 'show', 'review/new-loaf:a.md')).toBe('two');
    expect(git(t.remote, 'show', 'main:a.md')).toBe('one');
    // What was left out is still only here, and the main branch is as it is online.
    expect(sent.state.repos[0].changes).toEqual([{ path: 'later.md', state: 'new' }]);
    expect(git(t.site, 'rev-parse', 'main')).toBe(git(t.remote, 'rev-parse', 'main'));

    await checkReview(t.site, rules);
    t.put('a.md', 'three\n');
    await sync(t.site, rules, 'As asked', ['a.md']);
    t.hub.change(11, { latestReviews: [{ author: { login: 'bo' }, state: 'APPROVED' }] });
    expect((await reviewState(t.site, rules, t.tools)).pull).toMatchObject({ answer: 'approved', by: ['bo'], head: git(t.site, 'rev-parse', 'HEAD') });

    t.hub.squash(11);
    expect((await reviewState(t.site, rules, t.tools)).pull?.state).toBe('merged');
    const state = await leaveReview(t.site, rules, t.tools);
    expect(state.repos[0]).toMatchObject({ branch: 'main', ahead: 0, behind: 0, changes: [{ path: 'later.md', state: 'new' }] });
    expect([t.read('a.md'), t.read('b.md')]).toEqual(['three\n', 'older\n']);
    expect(git(t.site, 'branch', '--list', 'review/*')).toBe('');
  });

  it('takes an edit along to the main branch, also of a file that was in the review', async () => {
    const t = place();
    t.put('a.md', 'two\n');
    await sendForReview(t.site, rules, { title: 'x', text: '' }, t.tools);
    t.hub.squash(11);
    t.put('a.md', 'two and more\n');
    expect((await leaveReview(t.site, rules, t.tools)).repos[0]).toMatchObject({ branch: 'main', changes: [{ path: 'a.md', state: 'changed' }] });
    expect(t.read('a.md')).toBe('two and more\n');
  });

  it('keeps the branch of a review that is still open, and of one with something newer', async () => {
    const t = place();
    t.put('a.md', 'two\n');
    await sendForReview(t.site, rules, { title: 'x', text: '' }, t.tools);
    await leaveReview(t.site, rules, t.tools);
    expect(t.on()).toBe('main');
    expect(git(t.site, 'branch', '--list', 'review/x')).not.toBe('');
    git(t.site, 'checkout', '-q', 'review/x');
    t.hub.squash(11);
    t.put('a.md', 'newer\n');
    git(t.site, 'commit', '-qam', 'After it was in');
    expect((await reviewState(t.site, rules, t.tools)).pull).toBeNull();
    await leaveReview(t.site, rules, t.tools);
    expect(git(t.site, 'show', 'review/x:a.md')).toBe('newer');
  });

  it('gives an address to finish by hand without the tool, or a sign-in', async () => {
    const t = place();
    t.hub.signOut();
    t.put('a.md', 'two\n');
    const sent = await sendForReview(t.site, rules, { title: 'By hand', text: '' }, t.tools);
    expect(sent.review).toMatchObject({ pull: null, link: 'https://github.com/acme/site/compare/main...review/by-hand?expand=1&title=By+hand' });
    expect(git(t.remote, 'show', 'review/by-hand:a.md')).toBe('two');
    expect((await reviewState(t.site, rules, t.tools)).tool).toBe('signin');
    rmSync(join(t.base, 'hub', 'bin', 'gh'));
    expect(await reviewState(t.site, rules, t.tools)).toMatchObject({ tool: 'missing', pull: null, link: expect.stringContaining('main...review/by-hand') });
  });

  it('leaves everything as it was when a version could not be kept', async () => {
    const t = place();
    writeFileSync(join(t.site, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "Too long" >&2\nexit 1\n', { mode: 0o755 });
    t.put('a.md', 'two\n');
    await expect(sendForReview(t.site, rules, { title: 'x', text: '' }, t.tools)).rejects.toThrow(/Too long/);
    expect([t.on(), t.read('a.md'), git(t.site, 'branch', '--list', 'review/*')]).toEqual(['main', 'two\n', '']);
    // Kept, but not sent: it goes on from the new branch.
    rmSync(join(t.site, '.git', 'hooks', 'pre-commit'));
    writeFileSync(join(t.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await expect(sendForReview(t.site, rules, { title: 'x', text: '' }, t.tools)).rejects.toThrow(/kept on the branch “review\/x”/);
    expect(t.hub.read()).toEqual([]);
    rmSync(join(t.remote, 'hooks', 'pre-receive'));
    expect((await sendForReview(t.site, rules, { title: 'x', text: '', only: [] }, t.tools)).review.pull?.number).toBe(11);
  });

  it('is only for sites on GitHub that are online', async () => {
    const t = place();
    git(t.site, 'remote', 'set-url', 'origin', t.remote);
    expect(await reviewState(t.site, rules, t.tools)).toMatchObject({ possible: false, on: false, why: expect.stringContaining('on GitHub') });
    // So publishing is not in the way there.
    await checkReview(t.site, rules);
    expect((await gitState(t.site)).git).toBe(true);
    expect(existsSync(join(t.site, 'a.md'))).toBe(true);
  });
});

describe('the copy a review runs in', () => {
  it('has the files of the review, with the packages and variables of the site', async () => {
    const t = place();
    t.put('package.json', '{"dependencies":{"x":"1"}}');
    t.put('.gitignore', 'node_modules\n.env*\n');
    git(t.site, 'add', '-A');
    git(t.site, 'commit', '-qm', 'Packages');
    git(t.site, 'push', '-q');
    t.put('.env', 'KEY=mine');
    mkdirSync(join(t.site, 'node_modules', 'x'), { recursive: true });
    mkdirSync(join(t.site, 'node_modules', '.vite'));
    t.put('node_modules/x/index.js', '1');
    writeFileSync(join(t.site, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\ntouch "${t.base}/hook-ran"\n`, { mode: 0o755 });
    t.hub.open('bo/loaf', 'Loaf', (copy: string) => writeFileSync(join(copy, 'a.md'), 'theirs\n'));
    t.hub.open('bo/deps', 'Other packages', (copy: string) => writeFileSync(join(copy, 'package.json'), '{"dependencies":{"x":"2"}}'));
    t.put('a.md', 'mine\n');
    const make = async (number: number) => {
      const { head } = await reviewDetail(t.site, number, t.tools);
      const dir = join(t.base, `copy-${number}`);
      mkdirSync(dir);
      await checkoutInto(dir, t.site, head);
      await furnish(dir, t.site, '');
      return dir;
    };
    const one = await make(11);
    expect(readFileSync(join(one, 'a.md'), 'utf8')).toBe('theirs\n');
    expect(readFileSync(join(one, '.env'), 'utf8')).toBe('KEY=mine');
    expect([existsSync(join(one, 'node_modules/x/index.js')), existsSync(join(one, 'node_modules/.vite')), existsSync(join(t.site, 'node_modules/.vite'))]).toEqual([true, false, true]);
    expect(git(one, 'status', '--porcelain')).toBe('');
    // What it writes there stays there.
    writeFileSync(join(one, 'node_modules/x/index.js'), '2');
    expect([t.read('node_modules/x/index.js'), t.read('a.md'), git(t.site, 'worktree', 'list').split('\n').length]).toEqual(['1', 'mine\n', 1]);
    // With other packages it has to install its own.
    expect(existsSync(join(await make(12), 'node_modules'))).toBe(false);
    expect(existsSync(join(t.base, 'hook-ran'))).toBe(false);
  });

  it('is not made for a review from outside, or an older version', async () => {
    const t = place();
    t.hub.open('bo/loaf', 'Loaf', (copy: string) => writeFileSync(join(copy, 'a.md'), 'theirs\n'));
    const { head } = await reviewDetail(t.site, 11, t.tools);
    await headToRun(t.site, 11, head, t.tools);
    await expect(headToRun(t.site, 11, git(t.site, 'rev-parse', 'HEAD'), t.tools)).rejects.toThrow(/added to it since/);
    t.hub.change(11, { isCrossRepository: true });
    await expect(headToRun(t.site, 11, head, t.tools)).rejects.toThrow(/anyone can make/);
  });
});

describe('the reviews of others', () => {
  const opened = () => {
    const t = place();
    const one = t.hub.open('bo/loaf', 'Better loaf', (copy: string) => {
      writeFileSync(join(copy, 'a.md'), 'better\n');
      writeFileSync(join(copy, 'new.md'), 'new\n');
      writeFileSync(join(copy, 'x.png'), Buffer.from([137, 80, 0, 1]));
      rmSync(join(copy, 'b.md'));
    }, { body: 'Please look.', reviewRequests: [{ login: 'ann' }], comments: [{ author: { login: 'cy' }, body: 'Nice', createdAt: '2026-12-02T00:00:00Z' }], inline: [{ user: { login: 'cy' }, body: 'Really?', path: 'a.md', line: 1, created_at: '2026-12-01T00:00:00Z' }] });
    return { ...t, one };
  };

  it('lists them, and shows what is different without touching the folder', async () => {
    const t = opened();
    // The site went on in the meantime, which is not part of the review.
    t.put('later.md', 'later\n');
    git(t.site, 'add', '-A');
    git(t.site, 'commit', '-qm', 'Later');
    git(t.site, 'push', '-q');
    t.hub.open('bo/draft', 'Not finished', (copy: string) => writeFileSync(join(copy, 'c.md'), 'c\n'), { isDraft: true });
    t.put('a.md', 'mine\n');
    const list = await listReviews(t.site, t.tools);
    const refs = git(t.site, 'for-each-ref');
    expect(list.items.map((i) => [i.number, i.title, i.author, i.mine, i.forMe])).toEqual(expect.arrayContaining([[11, 'Better loaf', 'bo', false, true], [12, 'Not finished', 'bo', false, false]]));
    const one = await reviewDetail(t.site, 11, t.tools);
    expect(one).toMatchObject({ text: 'Please look.', into: 'main', branch: 'bo/loaf', mayMerge: true, hold: '' });
    expect(one.files).toEqual([{ path: 'a.md', state: 'changed' }, { path: 'b.md', state: 'deleted' }, { path: 'new.md', state: 'new' }, { path: 'x.png', state: 'new' }]);
    expect(one.remarks.map((r) => [r.by, r.path])).toEqual([['cy', 'a.md'], ['cy', undefined]]);
    expect(await reviewFile(t.site, one.from, one.head, 'a.md')).toEqual({ state: 'changed', before: 'one\n', after: 'better\n' });
    expect(await reviewFile(t.site, one.from, one.head, 'b.md')).toMatchObject({ state: 'deleted', after: null });
    expect(await reviewFile(t.site, one.from, one.head, 'x.png')).toMatchObject({ unreadable: 'binary' });
    expect(await reviewAsset(t.site, one.head, 'x.png')).toEqual(Buffer.from([137, 80, 0, 1]));
    expect(await reviewFile(t.site, 'HEAD', one.head, 'a.md')).toBeNull();
    expect([t.on(), t.read('a.md'), git(t.site, 'for-each-ref')]).toEqual(['main', 'mine\n', refs]);
    expect((await reviewDetail(t.site, 12, t.tools)).hold).toMatch(/draft/);
  });

  it('answers the version that was looked at, and merges only that', async () => {
    const t = opened();
    const seen = await reviewDetail(t.site, 11, t.tools);
    await expect(answerReview(t.site, { number: 11, head: seen.head, answer: 'changes', text: ' ' }, t.tools)).rejects.toThrow(/what has to change/);
    await answerReview(t.site, { number: 11, head: seen.head, answer: 'changes', text: '@file and "quotes"' }, t.tools);
    expect(await reviewDetail(t.site, 11, t.tools)).toMatchObject({ answer: 'changes', by: ['ann'], remarks: expect.arrayContaining([expect.objectContaining({ by: 'ann', answer: 'changes', text: '@file and "quotes"' })]) });
    writeFileSync(join(t.one.copy, 'a.md'), 'even better\n');
    t.one.again('As asked');
    await expect(answerReview(t.site, { number: 11, head: seen.head, answer: 'approved', text: '' }, t.tools)).rejects.toThrow(/added to it since/);
    await expect(mergeReview(t.site, 11, seen.head, t.tools)).rejects.toThrow(/did not merge it/);
    const now = await reviewDetail(t.site, 11, t.tools);
    await answerReview(t.site, { number: 11, head: now.head, answer: 'approved', text: '' }, t.tools);
    expect((await listReviews(t.site, t.tools)).items[0]).toMatchObject({ answer: 'approved' });
    expect(await mergeReview(t.site, 11, now.head, t.tools)).toEqual({ merged: true });
    expect(git(t.remote, 'show', 'main:a.md')).toBe('even better');
    expect((await listReviews(t.site, t.tools)).items).toEqual([]);
    await expect(reviewDetail(t.site, 99, t.tools)).rejects.toThrow(/PullRequest/);
    t.hub.signOut();
    expect(await listReviews(t.site, t.tools)).toMatchObject({ tool: 'signin', items: [] });
  });

  it('says what is in the way of a merge', () => {
    const hold = (raw: object) => holdOf(raw as never, readReview({ baseRefName: 'main', ...raw }, 'ann'));
    expect(hold({ mergeStateStatus: 'CLEAN' })).toBe('');
    expect(hold({ mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' })).toMatch(/approval/);
    expect(hold({ mergeStateStatus: 'BEHIND' })).toMatch(/up to date/);
    expect(hold({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })).toMatch(/same text/);
    expect(mergeWay({ mergeCommitAllowed: true, squashMergeAllowed: true, viewerDefaultMergeMethod: 'SQUASH' })).toBe('squash');
    expect(mergeWay({ mergeCommitAllowed: false, rebaseMergeAllowed: true, viewerDefaultMergeMethod: 'MERGE' })).toBe('rebase');
  });
});

describe('a site with its content in a repository of its own', () => {
  function parted() {
    const t = place();
    const [source, content, inside] = [join(t.base, 'source'), join(t.base, 'content.git'), join(t.site, 'content')];
    const me = (cwd: string) => [['user.name', 'T'], ['user.email', 't@localhost'], ['commit.gpgsign', 'false']].forEach(([k, v]) => git(cwd, 'config', k, v));
    mkdirSync(source);
    git(source, 'init', '-q', '-b', 'main');
    me(source);
    writeFileSync(join(source, 'loaf.md'), 'one\n');
    git(source, 'add', '-A');
    git(source, 'commit', '-qm', 'Start');
    git(t.base, 'init', '-q', '--bare', '-b', 'main', content);
    git(source, 'push', '-q', content, 'main');
    git(t.site, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', '-b', 'main', content, 'content');
    me(inside);
    git(t.site, 'commit', '-qm', 'Content');
    git(t.site, '-c', `url.${t.remote}.insteadOf=https://github.com/acme/site.git`, 'push', '-q');
    // As after a clone.
    git(inside, 'checkout', '-q', '--detach');
    const hub = fakeGitHubs(join(t.base, 'hubs'), t.site, { remotes: { site: t.remote, content } });
    const uses = (ref = 'main') => git(t.remote, 'rev-parse', `${ref}:content`);
    return { ...t, content, inside, hub, uses, tools: { env: hub.env, rules, folders: ['content'] }, tip: () => git(content, 'rev-parse', 'main'), at: () => [t.on(), git(inside, 'branch', '--show-current')] };
  }
  const open = { ...rules, disabledBranches: [] };

  it('sends only the content when nothing else changed, and points the site to it once it is in', async () => {
    const t = parted();
    const tools = { ...t.tools, rules: open };
    expect(await reviewState(t.site, open, tools)).toMatchObject({ possible: true, on: true, base: 'main', branch: 'main', pull: null, parts: [{ path: 'content', branch: 'main' }, { path: '' }] });
    t.put('content/loaf.md', 'two\n');
    await expect(checkReview(t.site, open, tools)).rejects.toThrow(/reviewed first/);
    const started = t.uses();
    const sent = await sendForReview(t.site, open, { title: 'Loaf', text: 'Look.', only: ['content/loaf.md'] }, tools);
    expect(sent.review).toMatchObject({ branch: 'review/loaf', sent: true, pull: { number: 11, state: 'open' } });
    expect([t.at(), t.hub.read(), t.hub.content.read().length]).toEqual([['main', 'review/loaf'], [], 1]);
    expect(git(t.content, 'show', 'review/loaf:loaf.md')).toBe('two');
    // Publishing would put the site on content that nobody agreed to.
    await expect(checkReview(t.site, open, tools)).rejects.toThrow(/reviewed first/);
    // More of it, and now the site as well.
    t.put('content/loaf.md', 'three\n');
    t.put('a.md', 'with it\n');
    const more = await sendForReview(t.site, open, { title: 'More', text: '' }, tools);
    expect(more.review.parts.map((p) => [p.path, p.branch, p.pull?.number])).toEqual([['content', 'review/loaf', 11], ['', 'review/loaf', 11]]);
    expect(t.hub.read()[0].body).toMatch(/acme\/content#11/);
    expect(git(t.content, 'show', 'review/loaf:loaf.md')).toBe('three');
    // The site keeps the content it has, so two reviews never clash over that.
    expect(t.uses('review/loaf')).toBe(started);

    const site = await reviewDetail(t.site, 11, tools);
    const one = await reviewDetail(t.site, 11, tools, 'content');
    expect(site).toMatchObject({ part: '', files: [{ path: 'a.md', state: 'changed' }], hold: expect.stringMatching(/#11 in “content”.*first/), together: [{ part: 'content', number: 11 }] });
    expect(one).toMatchObject({ part: 'content', files: [{ path: 'content/loaf.md', state: 'changed' }], hold: '', together: [{ part: '', number: 11 }] });
    expect(await reviewFile(t.site, one.from, one.head, 'content/loaf.md', 'content', tools)).toMatchObject({ before: 'one\n', after: 'three\n' });
    expect(await reviewFile(t.site, one.from, one.head, 'loaf.md', 'content', tools)).toBeNull();
    await expect(reviewFile(t.site, one.from, one.head, '../x', '..', tools)).rejects.toThrow(/could not be found/);
    expect((await listReviews(t.site, tools)).items.map((i) => i.part).sort()).toEqual(['', 'content']);

    // Both run together.
    const dir = join(t.base, 'copy');
    mkdirSync(dir);
    await checkoutAll(dir, t.site, new Map([['', site.head], ['content', one.head]]));
    expect([readFileSync(join(dir, 'a.md'), 'utf8'), readFileSync(join(dir, 'content/loaf.md'), 'utf8')]).toEqual(['with it\n', 'three\n']);
    const alone = join(t.base, 'alone');
    mkdirSync(alone);
    await checkoutAll(alone, t.site, new Map([['', site.head]]));
    expect(readFileSync(join(alone, 'content/loaf.md'), 'utf8')).toBe('one\n');

    await expect(mergeReview(t.site, 11, site.head, tools)).rejects.toThrow(/has to go in first/);
    expect(await mergeReview(t.site, 11, one.head, tools, 'content')).toEqual({ merged: true, content: null });
    expect(t.uses()).toBe(started);
    expect((await reviewState(t.site, open, tools)).pull).toMatchObject({ state: 'open' });
    const refs = git(t.site, 'status', '--porcelain');
    expect(await mergeReview(t.site, 11, site.head, tools)).toEqual({ merged: true, content: { how: 'done' } });
    expect([t.uses(), git(t.remote, 'show', 'main:a.md'), git(t.site, 'status', '--porcelain')]).toEqual([t.tip(), 'with it', refs]);
    expect((await reviewState(t.site, open, tools)).pull?.state).toBe('merged');
    await leaveReview(t.site, open, tools);
    expect([t.at(), t.read('content/loaf.md'), git(t.inside, 'branch', '--list', 'review/*')]).toEqual([['main', 'main'], 'three\n', '']);
    expect(await listReviews(t.site, tools)).toMatchObject({ items: [] });
  }, 60_000);

  it('runs what is in the review, also where a link has the full path of the folder', async () => {
    const t = parted();
    symlinkSync(join(t.site, 'content'), join(t.site, 'posts'));
    symlinkSync('content', join(t.site, 'near'));
    symlinkSync(t.base, join(t.site, 'far'));
    git(t.site, 'add', 'posts', 'near', 'far');
    git(t.site, 'commit', '-q', '-m', 'Links');
    const dir = join(t.base, 'copy');
    mkdirSync(dir);
    await checkoutAll(dir, t.site, new Map([['', git(t.site, 'rev-parse', 'HEAD')]]));
    t.put('content/loaf.md', 'mine\n');
    expect(readFileSync(join(dir, 'posts/loaf.md'), 'utf8')).toBe('one\n');
    expect(['posts', 'near', 'far'].map((n) => readlinkSync(join(dir, n)))).toEqual([join(dir, 'content'), 'content', t.base]);
    expect(readlinkSync(join(t.site, 'posts'))).toBe(join(t.site, 'content'));
  });

  it('makes a review of using new content, where the site takes nothing directly', async () => {
    const t = parted();
    t.put('content/loaf.md', 'two\n');
    await sendForReview(t.site, open, { title: 'Loaf', text: '' }, t.tools);
    expect((await listReviews(t.site, t.tools)).behind).toBeUndefined();
    // On GitHub itself, where nothing points the site to it.
    t.hub.content.squash(11);
    expect((await listReviews(t.site, t.tools)).behind).toEqual(['content']);
    const before = t.uses();
    // The rules here say that nothing is published from “main”.
    expect(await pointToContent(t.site, t.tools)).toMatchObject({ how: 'review', url: expect.stringContaining('/acme/site/pull/11') });
    const [pull] = t.hub.read();
    expect([t.uses(), t.uses(pull.branch)]).toEqual([before, t.tip()]);
    const it = await reviewDetail(t.site, 11, t.tools);
    expect(it).toMatchObject({ title: 'Use the latest content', files: [{ path: 'content', state: 'folder' }], hold: '' });
    await mergeReview(t.site, 11, it.head, t.tools);
    expect(t.uses()).toBe(t.tip());
    expect(await pointToContent(t.site, t.tools)).toEqual({ how: 'same' });
    // GitHub can refuse it as well.
    t.hub.content.open('bo/x', 'X', (copy: string) => writeFileSync(join(copy, 'loaf.md'), 'four\n'));
    t.hub.content.squash(12);
    writeFileSync(join(t.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nread a b ref\n[ "$ref" != refs/heads/main ] || { echo "GH006: Protected branch update failed" >&2; exit 1; }\n', { mode: 0o755 });
    expect(await pointToContent(t.site, { ...t.tools, rules: open })).toMatchObject({ how: 'review' });
  }, 60_000);

  it('leaves everything as it was when a version could not be kept', async () => {
    const t = parted();
    const at = git(t.inside, 'rev-parse', 'HEAD');
    const hooks = git(t.inside, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\necho "Too long" >&2\nexit 1\n', { mode: 0o755 });
    t.put('content/loaf.md', 'two\n');
    t.put('a.md', 'two\n');
    await expect(sendForReview(t.site, open, { title: 'x', text: '' }, t.tools)).rejects.toThrow(/Too long/);
    expect([t.at(), git(t.inside, 'rev-parse', 'HEAD'), t.read('content/loaf.md'), git(t.inside, 'branch', '--list', 'review/*'), git(t.site, 'branch', '--list', 'review/*')]).toEqual([['main', ''], at, 'two\n', '', '']);
  }, 60_000);

  it('has nothing to do with a repository without content, and says when the content is not on GitHub', async () => {
    const t = parted();
    const theme = { ...t.tools, folders: ['pages'] };
    expect((await reviewState(t.site, open, theme)).parts.map((p) => p.path)).toEqual(['']);
    t.put('content/loaf.md', 'two\n');
    await expect(sendForReview(t.site, open, { title: 'x', text: '', only: ['content/loaf.md'] }, theme)).rejects.toThrow(/Leave them out/);
    git(t.inside, 'remote', 'set-url', 'origin', t.content);
    expect(await reviewState(t.site, open, t.tools)).toMatchObject({ possible: false, why: expect.stringContaining('“content” is not there') });
    expect(await reviewState(t.site, { ...open, submodule: { pull: true, push: false } }, t.tools)).toMatchObject({ possible: false, why: expect.stringContaining('from publishing “content”') });
  });

  it('counts as one review for who sent it', () => {
    const pull = (more: object) => ({ ...readPull({ number: 1, state: 'OPEN', url: 'u' }), ...more });
    const part = (path: string, more: object): ReviewPart => ({ path, base: 'main', branch: 'review/x', sent: true, tool: 'ok', link: `l${path}`, pull: null, ...more });
    const all = (...pulls: object[]) => asOne(pulls.map((p, i) => part(String(i), { pull: pull(p) }))).pull;
    expect(all({ answer: 'approved', by: ['a'] }, { answer: 'waiting' })?.answer).toBe('waiting');
    expect(all({ answer: 'approved', by: ['a'] }, { answer: 'changes', by: ['b'] })).toMatchObject({ answer: 'changes', by: ['b'] });
    expect(all({ state: 'merged' }, { state: 'open', checks: 'failing' })).toMatchObject({ state: 'open', checks: 'failing' });
    expect(all({ state: 'merged' }, { state: 'merged' })?.state).toBe('merged');
    expect(asOne([part('c', { pull: pull({}) }), part('', {})])).toMatchObject({ pull: null, link: 'l' });
    expect([readReviewId(reviewId('src/a@b', 4)), readReviewId('7'), readReviewId('x'), readReviewId(undefined)]).toEqual([{ part: 'src/a@b', number: 4 }, { part: '', number: 7 }, null, null]);
  });
});
