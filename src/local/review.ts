// Reviews of a site on GitHub. Git puts the changes on a branch and sends it; GitHub's own tool
// opens the pull request and tells how it goes, with its own sign-in. The app has none.

import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { branchProblem } from '../core/branches';
import { isInside } from '../core/paths';
import { asOne, compareUrl, type ContentUse, gitHubRepo, type Pull, readPull, reviewBranch, type ReviewPart, type ReviewState } from '../core/review';
import type { GitRepoState, GitRules, GitState } from '../core/types';
import { findOnPath } from './ai/tools';
import { listBranches, switchBranch } from './branches';
import { explain, GitError, gitState, NETWORK, remoteOf, run, submoduleBranch, sync, type SyncStep } from './git';
import { quiet } from './needs';

export interface Tools {
  /** For tests: where to look for GitHub's tool. */
  env?: NodeJS.ProcessEnv;
  rules?: GitRules;
  /** Where the site keeps what people write. Another repository inside the site, such as a theme
   *  of someone else, has nothing to do with its reviews. */
  folders?: string[];
}

export interface Ran {
  tool: ReviewState['tool'];
  ok: boolean;
  out: string;
  err: string;
}
export const said = (ran: Ran) => ran.err.split('\n').pop()?.slice(0, 300) || 'GitHub did not answer.';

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
    return { tool: asked.tool, pull: null, ...(asked.tool === 'ok' && { problem: said(asked) }) };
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

/** A repository with reviews: the site, or a content folder of its own. */
export interface Place {
  /** '' for the site itself. */
  path: string;
  cwd: string;
  site: GitRepoState;
  repo: string;
  base: string;
}
/** Where reviews of this site go, or why it can't have any. The site itself is the last. */
export async function placesOf(root: string, state: GitState, tools: Tools = {}): Promise<Place[] | string> {
  if (!state.git) {
    return 'This folder is not a Git repository.';
  }
  const places: Place[] = [];
  for (const site of state.repos) {
    const { path } = site;
    if (path && tools.folders && !tools.folders.some((f) => f === path || isInside(path, f) || isInside(f, path))) {
      continue;
    }
    if (path && tools.rules && !tools.rules.submodule.push) {
      return `The settings of this site keep the app from publishing “${path}”, so changes to it can’t be reviewed.`;
    }
    const cwd = join(root, path);
    const remote = await remoteOf(cwd);
    // The address as it was written down: Git can be told to use another one for it.
    const repo = remote && gitHubRepo((await run(cwd, ['config', '--get', `remote.${remote}.url`])).out);
    if (!repo) {
      return path ? `Reviews work for sites on GitHub, and the repository of “${path}” is not there.` : 'Reviews work for sites on GitHub, and this one is not there.';
    }
    let base = (path && (await submoduleBranch(root, path, tools.rules ?? ANY))) || site.base;
    if (!base) {
      // Known after a clone, but not when the repository was made here.
      await run(cwd, ['remote', 'set-head', remote, '--auto'], 30_000);
      base = (await run(cwd, ['symbolic-ref', '-q', `refs/remotes/${remote}/HEAD`])).out.trim().slice(`refs/remotes/${remote}/`.length);
    }
    if (!base) {
      return `${path ? `“${path}”` : 'The site'} is not on GitHub yet. Publish it once, and after that changes can be reviewed.`;
    }
    places.push({ path, cwd, site, repo, base });
  }
  return places;
}
const ANY: GitRules = { enabled: true, commitMessage: '', requiresCommitMessage: [], disabledBranches: [], submodule: { pull: true, push: true } };

export async function placesFor(root: string, tools: Tools): Promise<Place[]> {
  const places = await placesOf(root, await gitState(root), tools);
  if (typeof places === 'string') {
    throw new GitError(places);
  }
  return places;
}

/** A content folder is often on no branch: then it is at a version of the base. */
const branchOf = ({ path, site, base }: Place) => site.branch || (path ? base : '');
const partOf = (place: Place): ReviewPart => {
  const [{ path, site, repo, base }, branch] = [place, branchOf(place)];
  return { path, base, branch, sent: site.upstream, tool: 'ok', pull: null, link: branch && branch !== base ? compareUrl(repo, base, branch) : '' };
};
const partsOf = (places: Place[], tools: Tools) =>
  Promise.all(places.map(async (place): Promise<ReviewPart> => {
    const part = partOf(place);
    return part.link ? { ...part, ...(await pullOf(tools, place.cwd, place.repo, part.branch)) } : part;
  }));

export async function reviewState(root: string, rules: GitRules, tools: Tools = {}): Promise<ReviewState> {
  const places = await placesOf(root, await gitState(root), { ...tools, rules });
  if (typeof places === 'string') {
    return { possible: false, why: places, on: false, base: '', branch: '', sent: false, tool: 'ok', pull: null, link: '', parts: [] };
  }
  return { possible: true, on: !!rules.review, ...asOne(rules.review ? await partsOf(places, tools) : places.map(partOf)) };
}

/** Publishing straight to the branch the site is made from is what a review is there to prevent. */
export async function checkReview(root: string, rules: GitRules, tools: Tools = {}): Promise<void> {
  if (rules.review) {
    const places = await placesOf(root, await gitState(root), { ...tools, rules });
    if (typeof places === 'string') {
      return;
    }
    const direct = places.find((p) => p.site.branch === p.base) ?? (places.length > 1 ? places[0] : null);
    if (direct) {
      throw new GitError(`Changes to “${direct.base}” are reviewed first. Send them for review instead.`);
    }
  }
}

export interface Sent {
  state: GitState;
  steps: SyncStep[];
  /** The review it is in now, and where to open it by hand when that could not be done from here. */
  review: Omit<ReviewState, 'possible' | 'on' | 'why'>;
}

const tipOf = async (cwd: string, ref = 'HEAD') => (await run(cwd, ['rev-parse', '--verify', '-q', ref])).out.trim();

/** Put the chosen changes on a branch of their own, send that, and open a review of it. Changes in
 *  more than one repository get one in each, under the same name. What is under review already
 *  gets the new changes added. */
export async function sendForReview(root: string, rules: GitRules, { title, text, only }: { title: string; text: string; only?: string[] }, given: Tools = {}): Promise<Sent> {
  if (!title.trim()) {
    throw new GitError('Say what you changed first.');
  }
  const tools = { ...given, rules };
  const now = await gitState(root);
  const places = await placesOf(root, now, tools);
  if (typeof places === 'string') {
    throw new GitError(places);
  }
  const chosen = (r: GitRepoState) => r.changes.filter((c) => c.state !== 'folder' && (!only || only.includes(r.path ? `${r.path}/${c.path}` : c.path)));
  const other = now.repos.find((r) => !places.some((p) => p.path === r.path) && chosen(r).length > 0);
  if (other && only) {
    throw new GitError(`“${other.path}” is a repository of its own that has no content of this site, so changes in it can’t be reviewed here. Leave them out.`);
  }
  if (places.some((p) => !branchOf(p))) {
    throw new GitError('The site is not on a branch. Switch to one first.');
  }
  const going = places.filter((p) => branchOf(p) !== p.base || p.site.ahead > 0 || chosen(p.site).length > 0);
  if (going.length === 0) {
    throw new GitError('Choose at least one change to send.');
  }
  const [fresh, running] = [going.filter((p) => branchOf(p) === p.base), going.filter((p) => branchOf(p) !== p.base)];
  const before = new Map(await Promise.all(going.map(async (p) => [p.path, await tipOf(p.cwd)] as const)));
  const known = new Map(await Promise.all(running.map(async (p) => [p.path, await pullOf(tools, p.cwd, p.repo, p.site.branch)] as const)));
  const done = running.find((p) => known.get(p.path)?.pull?.state === 'merged');
  if (done && going.length > 1) {
    throw new GitError(`What you sent from ${done.path ? `“${done.path}”` : 'the site'} is in already. Go back to “${done.base}” first, and then send the rest.`);
  }
  let branch = '';
  if (fresh.length > 0) {
    const lists = (await listBranches(root, { fetch: true })).filter((l) => fresh.some((p) => p.path === l.path));
    const names = lists.flatMap((l) => l.branches.map((b) => b.name));
    // The same name says that they belong together.
    branch = running.length > 0 && !branchProblem(running[0].site.branch, names) ? running[0].site.branch : reviewBranch(title, names);
  }
  const moved: Place[] = [];
  /** Where nothing was kept yet, it is as if the branch was never made. True: that is so everywhere. */
  const undo = async () => {
    let all = true;
    for (const p of moved) {
      const at = before.get(p.path)!;
      if ((await tipOf(p.cwd)) !== at) {
        all = false;
      } else if ((await run(p.cwd, ['checkout', '-q', ...(p.site.branch ? [p.base] : ['--detach', at]), '--'])).ok) {
        await run(p.cwd, ['branch', '-D', branch]);
      }
    }
    return all;
  };
  let result: { steps: SyncStep[]; state: GitState };
  try {
    for (const p of fresh) {
      await switchBranch(root, rules, { path: p.path, name: branch, create: true, keep: null });
      moved.push(p);
    }
    result = await sync(root, rules, title, only, places.length > 1 ? going.map((p) => p.path) : undefined);
  } catch (e) {
    if (!(await undo()) && e instanceof GitError) {
      throw new GitError(`${e.message} Your changes are kept on the branch “${branch}”. You can send them again from there.`, e.paths, e.clash);
    }
    throw e;
  }
  for (const { cwd, base, site } of fresh) {
    if (site.upstream && site.ahead > 0) {
      // Versions that were kept here and never sent are part of the review now. Left on the base
      // too, they would come back as something to combine once the review is in.
      const [mine, theirs] = await Promise.all([`refs/heads/${base}`, `${base}@{upstream}`].map((r) => tipOf(cwd, r)));
      if (mine && theirs) {
        await run(cwd, ['update-ref', '-m', 'sent for review', `refs/heads/${base}`, theirs, mine]);
      }
    }
  }
  const parts: ReviewPart[] = [];
  /** The review of the content, which the one of the site names: GitHub then links both. */
  const names: string[] = [];
  for (const place of places) {
    const { path, cwd, repo, base } = place;
    if (!going.includes(place)) {
      parts.push(partOf(place));
      continue;
    }
    const on = fresh.includes(place) ? branch : place.site.branch;
    const body = [text.trim(), ...(names.length > 0 ? [`The content for this is in ${names.join(' and ')}. That goes in first.`] : [])].filter(Boolean).join('\n\n');
    const part = { path, base, branch: on, sent: true, link: compareUrl(repo, base, on, title.trim(), body) };
    let found: Pick<ReviewPart, 'tool' | 'pull' | 'problem'> = fresh.includes(place) ? { tool: 'ok', pull: null } : await pullOf(tools, cwd, repo, on);
    if (!found.pull) {
      const made = await gh(tools, cwd, ['pr', 'create', '--repo', repo, '--base', base, '--head', on, '--title', title.trim(), '--body', body]);
      if (made.ok || /already exists/i.test(made.err)) {
        const url = /https:\/\/github\.com\/\S+\/pull\/(\d+)/.exec(made.out);
        found = await pullOf(tools, cwd, repo, on);
        // GitHub can need a moment before it is in the list.
        found.pull ??= url ? { number: Number(url[1]), title: title.trim(), url: url[0], state: 'open', answer: 'waiting', by: [], comments: 0, checks: null, clash: false, head: await tipOf(cwd) } : null;
      } else {
        found = { tool: made.tool, pull: null, ...(made.tool === 'ok' && { problem: said(made) }) };
      }
    }
    if (path && found.pull) {
      names.push(`${repo}#${found.pull.number}`);
    }
    parts.push({ ...part, ...found });
  }
  return { ...result, review: asOne(parts) };
}

/** Back to the branch the site is made from, as it is online now. What is not sent goes along.
 *  The branch of a review that is in is removed here; GitHub still has it. */
export async function leaveReview(root: string, rules: GitRules, given: Tools = {}): Promise<GitState> {
  const tools = { ...given, rules };
  const away = (await placesFor(root, tools)).filter((p) => branchOf(p) !== p.base);
  const pulls = await Promise.all(away.map(async (p) => (p.site.branch ? (await pullOf(tools, p.cwd, p.repo, p.site.branch)).pull : null)));
  // All of them first, so that being offline does not leave it half way.
  for (const { path, cwd } of away) {
    const fetched = await run(cwd, ['fetch', '--no-tags'], NETWORK);
    if (!fetched.ok) {
      throw new GitError(explain(`The latest version of ${path ? `“${path}”` : 'the site'} could not be read`, fetched));
    }
  }
  for (const [i, { path, cwd, base, site }] of away.entries()) {
    // First the latest, and then to it: changes that go along then meet what they were made on.
    const [mine, theirs] = await Promise.all([`refs/heads/${base}`, `refs/remotes/${await remoteOf(cwd)}/${base}`].map((r) => tipOf(cwd, r)));
    if (mine && theirs && mine !== theirs && (await run(cwd, ['merge-base', '--is-ancestor', mine, theirs])).ok) {
      await run(cwd, ['update-ref', '-m', 'latest', `refs/heads/${base}`, theirs, mine]);
    }
    await switchBranch(root, rules, { path, name: base, create: false, keep: null });
    if (pulls[i]?.state === 'merged' && site.branch) {
      // Everything on it is in the review: that was looked at when it was found.
      await run(cwd, ['branch', '-D', site.branch]);
    }
  }
  return gitState(root);
}

const SHA = /^[0-9a-f]{40,64}$/;
/** The version that is online now, with everything of it on this computer. No name for it is changed. */
async function online({ cwd, base }: Place): Promise<string> {
  const remote = await remoteOf(cwd);
  const [tip] = await Promise.all([
    run(cwd, ['ls-remote', remote, `refs/heads/${base}`], 30_000),
    run(cwd, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--refmap=', remote, `refs/heads/${base}`], 60_000),
  ]);
  const sha = tip.out.split(/\s/)[0];
  return SHA.test(sha) && (await run(cwd, ['cat-file', '-e', `${sha}^{commit}`])).ok ? sha : '';
}
/** The version of a content folder that a version of the site uses. */
export async function usedBy(root: string, commit: string, path: string): Promise<string> {
  return /^160000 commit ([0-9a-f]{40,64})\t/.exec((await run(root, ['ls-tree', commit, '--', path])).out)?.[1] ?? '';
}

/** The content that is online and that the site does not use yet. A site that uses something else
 *  than an earlier version was set to that by someone, and is left alone. */
export async function newContent(root: string, places: Place[]): Promise<{ tip: string; parts: Array<{ path: string; to: string }> }> {
  const site = places.at(-1)!;
  const [tip, ...tips] = await Promise.all([site, ...places.slice(0, -1)].map(online));
  const parts: Array<{ path: string; to: string }> = [];
  for (const [i, { path, cwd }] of places.slice(0, -1).entries()) {
    const used = tip && tips[i] ? await usedBy(root, tip, path) : '';
    if (used && used !== tips[i] && (await run(cwd, ['merge-base', '--is-ancestor', used, tips[i]])).ok) {
      parts.push({ path, to: tips[i] });
    }
  }
  return { tip, parts };
}

/** Make the site use the content that is online now. The folder is not touched for it: the version
 *  is made next to it. Where the branch takes nothing directly, it becomes a review of its own. */
export async function pointToContent(root: string, tools: Tools = {}): Promise<ContentUse> {
  const places = await placesFor(root, tools);
  const site = places.at(-1)!;
  const failed = (problem: string): ContentUse => ({ how: 'failed', problem });
  for (let again = true; ; again = false) {
    const { tip, parts } = await newContent(root, places);
    if (!tip) {
      return failed('The site could not be read from GitHub with Git.');
    }
    if (parts.length === 0) {
      return { how: 'same' };
    }
    const dir = await mkdtemp(join(tmpdir(), 'frontmatter-index-'));
    let commit = '';
    try {
      const env = { GIT_INDEX_FILE: join(dir, 'index') };
      const steps = [['read-tree', tip], ...parts.map((p) => ['update-index', '--add', '--cacheinfo', `160000,${p.to},${p.path}`]), ['write-tree']];
      let last = { ok: true, out: '', err: '' };
      for (const step of steps) {
        last = last.ok ? await run(root, step, undefined, env) : last;
      }
      const sign = (await run(root, ['config', '--type=bool', '--get', 'commit.gpgsign'])).out.trim() === 'true';
      last = last.ok ? await run(root, ['commit-tree', last.out.trim(), '-p', tip, '-m', 'Use the latest content', ...(sign ? ['-S'] : [])], NETWORK) : last;
      if (!last.ok) {
        return failed(explain('The site could not be pointed to the new content', last));
      }
      commit = last.out.trim();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const remote = await remoteOf(root);
    const send = (branch: string) => run(root, ['push', remote, `${commit}:refs/heads/${branch}`], NETWORK);
    const allowed = !tools.rules?.disabledBranches.includes(site.base);
    if (allowed) {
      const pushed = await send(site.base);
      if (pushed.ok) {
        return { how: 'done' };
      }
      if (/non-fast-forward|fetch first|cannot lock ref/i.test(pushed.err) && again) {
        continue;
      }
      if (!/protected branch|GH006|GH013|rule violations|pull request/i.test(pushed.err)) {
        return failed(explain('The site could not be pointed to the new content', pushed));
      }
    }
    // Named after the content, so that asking for it twice does not make two.
    const branch = `review/content-${parts.map((p) => p.to.slice(0, 8)).join('-')}`;
    const there = (await run(root, ['ls-remote', remote, `refs/heads/${branch}`], 30_000)).out.trim();
    const pushed = there ? null : await send(branch);
    if (pushed && !pushed.ok) {
      return failed(explain('The site could not be pointed to the new content', pushed));
    }
    const made = await gh(tools, root, ['pr', 'create', '--repo', site.repo, '--base', site.base, '--head', branch, '--title', 'Use the latest content', '--body', `The site uses the latest version of ${parts.map((p) => p.path).join(' and ')}. That was reviewed already.`]);
    const url = /https:\/\/github\.com\/\S+\/pull\/\d+/.exec(`${made.out}\n${made.err}`)?.[0];
    return made.ok || url ? { how: 'review', url: url ?? `https://github.com/${site.repo}/pulls` } : failed(said(made));
  }
}

/** What was sent from the other repositories under the same name, and is still open. */
export async function openTogether(tools: Tools, places: Place[], place: Place, branch: string) {
  const others = branch === place.base ? [] : places.filter((p) => p !== place && p.base !== branch);
  const found = await Promise.all(others.map(async (p) => {
    const asked = await gh(tools, p.cwd, ['pr', 'list', '--repo', p.repo, '--head', branch, '--state', 'open', '--limit', '10', '--json', FIELDS]);
    if (!asked.ok) {
      throw new GitError(asked.tool === 'ok' ? said(asked) : 'GitHub’s own tool is not signed in.');
    }
    return (JSON.parse(asked.out || '[]') as Array<Record<string, unknown>>).filter((r) => r.isCrossRepository === false).map(readPull).filter((r) => r.state === 'open').map(({ number, title, head }) => ({ part: p.path, number, title, head }));
  }));
  return found.flat();
}
