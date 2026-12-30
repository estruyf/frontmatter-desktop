// Reviews of a site on GitHub. Git puts the changes on a branch and sends it; GitHub's own tool
// opens the pull request and tells how it goes, with its own sign-in. The app has none.

import { execFile } from 'node:child_process';
import { compareUrl, gitHubRepo, type Pull, readPull, reviewBranch, type ReviewState } from '../core/review';
import type { GitRepoState, GitRules, GitState } from '../core/types';
import { findOnPath } from './ai/tools';
import { listBranches, switchBranch } from './branches';
import { explain, GitError, gitState, NETWORK, remoteOf, run, sync, type SyncStep } from './git';
import { quiet } from './needs';

/** For tests: where to look for GitHub's tool. */
export interface Tools {
  env?: NodeJS.ProcessEnv;
}

export interface Ran {
  tool: ReviewState['tool'];
  ok: boolean;
  out: string;
  err: string;
}

export async function gh({ env }: Tools, cwd: string, args: string[]): Promise<Ran> {
  const program = await findOnPath('gh', env ?? process.env, !env);
  if (!program) {
    return { tool: 'missing', ok: false, out: '', err: '' };
  }
  return new Promise((resolve) => {
    const child = execFile(program, args, { cwd, env: { ...quiet(env ?? process.env), NO_COLOR: '1', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' }, windowsHide: true, timeout: 60_000, maxBuffer: 10_000_000 }, (error, out, err) => {
      const text = String(err).trim();
      // It ends with 4 when nobody is signed in. A sign-in that is no longer good is a 401.
      const signin = !!error && (error.code === 4 || /gh auth login|HTTP 401|Bad credentials/i.test(text));
      resolve({ tool: signin ? 'signin' : 'ok', ok: !error, out: String(out), err: text });
    });
    child.stdin?.end();
  });
}

const FIELDS = 'number,title,url,state,reviewDecision,latestReviews,reviews,comments,statusCheckRollup,mergeable,headRefOid,isCrossRepository';

/** The review of the branch the folder is on. One that is done only counts for what was in it. */
async function pullOf(tools: Tools, cwd: string, repo: string, branch: string): Promise<{ tool: ReviewState['tool']; pull: Pull | null; problem?: string }> {
  const asked = await gh(tools, cwd, ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'all', '--limit', '10', '--json', FIELDS]);
  if (!asked.ok) {
    return { tool: asked.tool, pull: null, ...(asked.tool === 'ok' && { problem: asked.err.split('\n').pop()?.slice(0, 300) || 'GitHub did not answer.' }) };
  }
  let found: Array<Record<string, unknown>>;
  try {
    found = JSON.parse(asked.out || '[]');
  } catch {
    return { tool: 'ok', pull: null, problem: 'GitHub’s tool gave an answer that can’t be read.' };
  }
  // A copy of the repository can have a branch with the same name.
  const pulls = found.filter((p) => !p.isCrossRepository).map(readPull).sort((a, b) => b.number - a.number);
  const open = pulls.find((p) => p.state === 'open');
  if (open || pulls.length === 0) {
    return { tool: 'ok', pull: open ?? null };
  }
  const [last] = pulls;
  const inside = async () => (await run(cwd, ['merge-base', '--is-ancestor', 'HEAD', last.head])).ok;
  if (!/^[0-9a-f]{40,64}$/.test(last.head)) {
    return { tool: 'ok', pull: null };
  }
  if (!(await run(cwd, ['cat-file', '-e', `${last.head}^{commit}`])).ok) {
    // Something was added to it on GitHub, and its branch can be gone.
    await run(cwd, ['fetch', '--quiet', '--no-tags', await remoteOf(cwd), `refs/pull/${last.number}/head`], 30_000);
  }
  return { tool: 'ok', pull: (await inside()) ? last : null };
}

export interface Place {
  site: GitRepoState;
  repo: string;
  base: string;
}
/** Where reviews of this site go, or why it can't have any. */
export async function placeOf(root: string, state: GitState): Promise<Place | string> {
  const site = state.repos.find((r) => r.path === '');
  if (!state.git || !site) {
    return 'This folder is not a Git repository.';
  }
  if (state.repos.length > 1) {
    return 'This site keeps its content in a repository of its own, and reviews don’t work with that yet.';
  }
  const remote = await remoteOf(root);
  // The address as it was written down: Git can be told to use another one for it.
  const repo = remote && gitHubRepo((await run(root, ['config', '--get', `remote.${remote}.url`])).out);
  if (!repo) {
    return 'Reviews work for sites on GitHub, and this one is not there.';
  }
  let { base } = site;
  if (!base) {
    // Known after a clone, but not when the repository was made here.
    await run(root, ['remote', 'set-head', remote, '--auto'], 30_000);
    base = (await run(root, ['symbolic-ref', '-q', `refs/remotes/${remote}/HEAD`])).out.trim().slice(`refs/remotes/${remote}/`.length);
  }
  return base ? { site, repo, base } : 'The site is not on GitHub yet. Publish it once, and after that changes can be reviewed.';
}

export async function reviewState(root: string, rules: GitRules, tools: Tools = {}): Promise<ReviewState> {
  const place = await placeOf(root, await gitState(root));
  if (typeof place === 'string') {
    return { possible: false, why: place, on: false, base: '', branch: '', tool: 'ok', pull: null, link: '' };
  }
  const { site, repo, base } = place;
  const about = { possible: true, on: !!rules.review, base, branch: site.branch, link: site.branch && site.branch !== base ? compareUrl(repo, base, site.branch) : '' };
  if (!rules.review || !about.link) {
    return { ...about, tool: 'ok', pull: null };
  }
  return { ...about, ...(await pullOf(tools, root, repo, site.branch)) };
}

/** Publishing straight to the branch the site is made from is what a review is there to prevent. */
export async function checkReview(root: string, rules: GitRules): Promise<void> {
  if (rules.review) {
    const place = await placeOf(root, await gitState(root));
    if (typeof place !== 'string' && place.site.branch === place.base) {
      throw new GitError(`Changes to “${place.base}” are reviewed first. Send them for review instead.`);
    }
  }
}

export interface Sent {
  state: GitState;
  steps: SyncStep[];
  pull: Pull | null;
  /** Where to open it by hand, when that could not be done from here. */
  link: string;
  problem?: string;
}

/** Put the chosen changes on a branch of their own, send that, and open a review of it. */
export async function sendForReview(root: string, rules: GitRules, { title, text, only }: { title: string; text: string; only?: string[] }, tools: Tools = {}): Promise<Sent> {
  if (!title.trim()) {
    throw new GitError('Say what you changed first.');
  }
  const place = await placeOf(root, await gitState(root));
  if (typeof place === 'string') {
    throw new GitError(place);
  }
  const { site, repo, base } = place;
  if (!site.branch) {
    throw new GitError('The site is not on a branch. Switch to one first.');
  }
  const head = async () => (await run(root, ['rev-parse', 'HEAD'])).out.trim();
  const [before, fromBase] = [await head(), site.branch === base];
  let branch = site.branch;
  if (fromBase) {
    if (site.ahead === 0 && (only ? only.length : site.changes.length) === 0) {
      throw new GitError('Choose at least one change to send.');
    }
    const known = (await listBranches(root, { fetch: true }))[0].branches.map((b) => b.name);
    branch = reviewBranch(title, known);
    await switchBranch(root, rules, { path: '', name: branch, create: true, keep: null });
  }
  let done: { steps: SyncStep[]; state: GitState };
  try {
    done = await sync(root, rules, title, only);
  } catch (e) {
    if (fromBase && (await head()) === before) {
      // Nothing was kept there, so it is as if it was never made.
      if ((await run(root, ['checkout', '-q', base, '--'])).ok) {
        await run(root, ['branch', '-D', branch]);
      }
    } else if (fromBase && e instanceof GitError) {
      throw new GitError(`${e.message} Your changes are kept on the branch “${branch}”. You can send them again from there.`, e.paths, e.clash);
    }
    throw e;
  }
  if (fromBase && site.upstream && site.ahead > 0) {
    // Versions that were kept here and never sent are part of the review now. Left on the base
    // too, they would come back as something to combine once the review is in.
    const [mine, theirs] = await Promise.all([`refs/heads/${base}`, `${base}@{upstream}`].map(async (r) => (await run(root, ['rev-parse', '--verify', '-q', r])).out.trim()));
    if (mine && theirs) {
      await run(root, ['update-ref', '-m', 'sent for review', `refs/heads/${base}`, theirs, mine]);
    }
  }
  const made = await gh(tools, root, ['pr', 'create', '--repo', repo, '--base', base, '--head', branch, '--title', title.trim(), '--body', text.trim()]);
  const link = compareUrl(repo, base, branch, title.trim(), text.trim());
  if (!made.ok && !/already exists/i.test(made.err)) {
    return { ...done, pull: null, link, ...(made.tool === 'ok' && { problem: made.err.split('\n').pop()?.slice(0, 300) || 'GitHub did not answer.' }) };
  }
  const { pull } = await pullOf(tools, root, repo, branch);
  const url = /https:\/\/github\.com\/\S+\/pull\/(\d+)/.exec(made.out);
  // GitHub can need a moment before it is in the list.
  return { ...done, link, pull: pull ?? (url ? { number: Number(url[1]), title: title.trim(), url: url[0], state: 'open', answer: 'waiting', by: [], comments: 0, checks: null, clash: false, head: await head() } : null) };
}

/** Back to the branch the site is made from, as it is online now. What is not sent goes along.
 *  The branch of a review that is in is removed here; GitHub still has it. */
export async function leaveReview(root: string, rules: GitRules, tools: Tools = {}): Promise<GitState> {
  const place = await placeOf(root, await gitState(root));
  if (typeof place === 'string') {
    throw new GitError(place);
  }
  const { site, repo, base } = place;
  if (site.branch === base) {
    return gitState(root);
  }
  const { pull } = site.branch ? await pullOf(tools, root, repo, site.branch) : { pull: null };
  const fetched = await run(root, ['fetch', '--no-tags'], NETWORK);
  if (!fetched.ok) {
    throw new GitError(explain('The latest version of the site could not be read', fetched));
  }
  // First the latest, and then to it: changes that go along then meet what they were made on.
  const [mine, theirs] = await Promise.all([`refs/heads/${base}`, `refs/remotes/${await remoteOf(root)}/${base}`].map(async (r) => (await run(root, ['rev-parse', '--verify', '-q', r])).out.trim()));
  if (mine && theirs && mine !== theirs && (await run(root, ['merge-base', '--is-ancestor', mine, theirs])).ok) {
    await run(root, ['update-ref', '-m', 'latest', `refs/heads/${base}`, theirs, mine]);
  }
  const state = await switchBranch(root, rules, { path: '', name: base, create: false, keep: null });
  if (pull?.state === 'merged' && site.branch) {
    // Everything on it is in the review: that was looked at when it was found.
    await run(root, ['branch', '-D', site.branch]);
  }
  return state;
}
