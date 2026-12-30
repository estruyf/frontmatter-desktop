// The branches of a site, and moving the folder from one to another. Nothing is sent, and what
// is not in a version yet is never lost: Git refuses, or it goes along.

import { join } from 'node:path';
import { branchName, branchProblem } from '../core/branches';
import { DRAFTS } from '../core/drafts';
import type { Branch, BranchList, GitRepoState, GitRules, GitState } from '../core/types';
import { COMMIT, explain, GitError, gitState, hasLoose, remoteOf, repoState, run } from './git';

async function branchesOf(cwd: string): Promise<Branch[]> {
  const remote = await remoteOf(cwd);
  const out = await run(cwd, ['for-each-ref', '--format=%(refname)%00%(committerdate:iso-strict)%00%(symref)', 'refs/heads', ...(remote ? [`refs/remotes/${remote}`] : [])]);
  const found = new Map<string, Branch>();
  for (const line of out.out.split('\n').filter(Boolean)) {
    const [ref, at, points] = line.split('\0');
    const here = ref.startsWith('refs/heads/');
    const name = ref.slice(here ? 11 : `refs/remotes/${remote}/`.length);
    // Drafts of the web version are branches too, but nobody works on one.
    if (points || name.startsWith(DRAFTS)) {
      continue;
    }
    const known = found.get(name);
    found.set(name, { name, here: here || !!known?.here, online: !here || !!known?.online, at: here ? at : known?.at ?? at });
  }
  return [...found.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.name.localeCompare(b.name));
}

/** The branches of the site, and of the content folders that are a repository of their own. */
export async function listBranches(root: string, { fetch = false } = {}): Promise<BranchList[]> {
  const { repos } = await gitState(root, { fetch });
  const lists = await Promise.all(repos.map(async (r): Promise<BranchList> => ({ path: r.path, current: r.branch, base: r.base, branches: await branchesOf(join(root, r.path)) })));
  // The site itself first.
  return lists.sort((a, b) => Number(b.path === '') - Number(a.path === ''));
}

export interface Switch {
  /** Which repository: '' for the site itself. */
  path: string;
  name: string;
  /** Make it, from what is here now. */
  create: boolean;
  /** Keep a version of the changes on the branch it leaves, with this message. Without it they go along. */
  keep: string | null;
}

/** The files Git names when they are in the way. */
const inTheWay = (err: string) => err.split('\n').filter((l) => l.startsWith('\t')).map((l) => l.trim());

async function keepVersion(cwd: string, now: GitRepoState, rules: GitRules, message: string): Promise<void> {
  if (!now.branch) {
    throw new GitError('This is not on a branch, so a version can’t be kept there. Take the changes along.');
  }
  if (rules.disabledBranches.includes(now.branch)) {
    throw new GitError(`The settings of this site don't allow publishing from “${now.branch}”. Take the changes along.`);
  }
  if (!message.trim() && rules.requiresCommitMessage.includes(now.branch)) {
    throw new GitError('Say what you changed first.');
  }
  // A content folder that points to another version is not something that was written here.
  const left = now.changes.filter((c) => c.state === 'folder').map((c) => c.path);
  let done = await run(cwd, ['add', '-A'], COMMIT);
  if (done.ok && left.length > 0) {
    done = await run(cwd, ['reset', '-q', '--', ...left]);
  }
  if (done.ok) {
    done = await run(cwd, ['commit', '-m', message.trim() || rules.commitMessage], COMMIT);
  }
  if (!done.ok) {
    throw new GitError(explain('A version could not be kept', done));
  }
}

export async function switchBranch(root: string, rules: GitRules, { path, name, create, keep }: Switch): Promise<GitState> {
  const now = (await gitState(root)).repos.find((r) => r.path === path);
  if (!now) {
    throw new GitError('This folder is not a Git repository, so it has no branches.');
  }
  const cwd = join(root, path);
  if (now.busy || now.changes.some((c) => c.state === 'conflict')) {
    throw new GitError('Git is in the middle of combining changes here. Finish or cancel that in a terminal or a Git program first.');
  }
  const branches = await branchesOf(cwd);
  const found = branches.find((b) => b.name === name);
  if (create) {
    const problem = name === branchName(name) ? branchProblem(name, branches.map((b) => b.name)) : 'Use letters or numbers for the name.';
    if (problem) {
      throw new GitError(problem);
    }
  } else if (!found) {
    throw new GitError(`There is no branch “${name}” any more.`);
  } else if (name === now.branch) {
    return gitState(root);
  }
  // A new branch starts at these, so there they are kept.
  if (!now.branch && !create && (await hasLoose(cwd))) {
    throw new GitError('There are versions here that are on no branch, and they would get lost. Make a new branch first: they will be on it.');
  }
  const kept = keep !== null && now.changes.some((c) => c.state !== 'folder');
  if (kept) {
    await keepVersion(cwd, now, rules, keep);
  }
  const to = create ? ['-b', name, '--no-track'] : found!.here ? [name] : ['-b', name, '--track', `${await remoteOf(cwd)}/${name}`];
  // A file that Git ignores here can be one the other branch has: that is not overwritten either.
  const done = await run(cwd, ['checkout', '-q', '--no-overwrite-ignore', ...to, '--'], COMMIT);
  // A program of the site that runs after a switch can fail, while the switch itself was made.
  if (!done.ok && (await repoState(root, path))?.branch !== name) {
    const files = inTheWay(done.err);
    const said = kept ? ` A version of your changes is kept on “${now.branch}”.` : '';
    if (files.length > 0) {
      const names = `${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`;
      throw new GitError(`“${name}” has another version of ${files.length === 1 ? 'a file' : 'files'} you changed (${names}), so your changes can’t go along. Nothing was switched, and your files are untouched.${said || (now.branch ? ` Keep them on “${now.branch}” to go on.` : '')}`, files.map((f) => (path ? `${path}/${f}` : f)));
    }
    throw new GitError(`${explain(`“${name}” could not be opened`, done)}${said}`);
  }
  return gitState(root);
}
