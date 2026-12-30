// Publishing from a folder: what changed since the last version in Git, and sending it on.
// A site can keep its content in a submodule; that one goes first, then the site itself, so
// that the site never points at content that is not there yet.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileComparison, FileVersion, GitChange, GitRepoState, GitRules, GitState } from '../core/types';
import { decode, gitBinary, readBytes, repositories } from './files';

/** Publishing could not be done. The message is for the person. */
export class GitError extends Error {
  /** `clash`: both sides changed these files, which can be settled in the app. */
  constructor(message: string, readonly paths: string[] = [], readonly clash = false) {
    super(message);
  }
}

export interface Ran {
  ok: boolean;
  out: string;
  err: string;
  /** Stopped because it took too long. */
  late?: boolean;
}

const LOCAL = 60_000;
export const NETWORK = 180_000;
/** Keeping a version can run the site's own checks, or wait for someone to unlock their key. */
export const COMMIT = 10 * 60_000;

export function run(cwd: string, args: string[], timeout = LOCAL, env: Record<string, string> = {}): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(
      gitBinary(),
      // A folder's own settings can name a program to watch it: not run, as nobody was asked.
      // A pull in the site must not move the content folder on its own: that one is done first.
      ['-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'core.quotepath=false', '--literal-pathspecs', ...args],
      // A file name is a name, also with a * in it.
      // Never wait for a password in a terminal nobody sees; never open an editor.
      { cwd, timeout, maxBuffer: 50_000_000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', LC_ALL: 'C', ...env } },
      (error, stdout, stderr) => resolve({ ok: !error, out: String(stdout), err: String(stderr), late: !!error?.killed && String(error.code) !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }),
    );
  });
}

/** Read `git status --porcelain=v2 --branch -z`. */
export function parseStatus(out: string): Pick<GitRepoState, 'branch' | 'upstream' | 'ahead' | 'behind' | 'changes'> {
  const state = { branch: '', upstream: false, ahead: 0, behind: 0, changes: [] as GitChange[] };
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (line.startsWith('# branch.head ')) {
      state.branch = line.slice(14) === '(detached)' ? '' : line.slice(14);
    } else if (line.startsWith('# branch.upstream ')) {
      state.upstream = true;
    } else if (line.startsWith('# branch.ab ')) {
      const [, ahead, behind] = /\+(\d+) -(\d+)/.exec(line) ?? [];
      state.ahead = Number(ahead) || 0;
      state.behind = Number(behind) || 0;
    } else if (line.startsWith('? ')) {
      state.changes.push({ path: line.slice(2), state: 'new' });
    } else if (line.startsWith('u ')) {
      state.changes.push({ path: line.split(' ').slice(10).join(' '), state: 'conflict' });
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const renamed = line[0] === '2';
      const fields = line.split(' ');
      const [xy, sub] = [fields[1], fields[2]];
      const path = fields.slice(renamed ? 9 : 8).join(' ');
      if (renamed) {
        // The old name comes as its own part.
        i++;
      }
      const kind = sub.startsWith('S') ? 'folder' : xy.includes('D') ? 'deleted' : xy.includes('A') ? 'new' : 'changed';
      state.changes.push({ path, state: kind });
    }
  }
  return state;
}

/** The place a repository publishes to; '' for none. */
export async function remoteOf(cwd: string): Promise<string> {
  const names = (await run(cwd, ['remote'])).out.split('\n').map((l) => l.trim()).filter(Boolean);
  return names.includes('origin') ? 'origin' : names[0] ?? '';
}

/** Versions that are on no branch would be left behind by switching, where nobody finds them. */
export async function hasLoose(cwd: string): Promise<boolean> {
  const loose = await run(cwd, ['rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes']);
  return !loose.ok || Number(loose.out.trim()) > 0;
}

/** A renamed file is one that is gone and one that is new, so that either can be left out. */
export async function repoState(root: string, path: string): Promise<GitRepoState | null> {
  const cwd = join(root, path);
  const status = await run(cwd, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames']);
  if (!status.ok) {
    return null;
  }
  const [remote, dir] = await Promise.all([remoteOf(cwd), run(cwd, ['rev-parse', '--absolute-git-dir'])]);
  const base = remote && (await run(cwd, ['symbolic-ref', '-q', `refs/remotes/${remote}/HEAD`])).out.trim().slice(`refs/remotes/${remote}/`.length);
  const gitDir = dir.out.trim();
  const busy = !gitDir ? null : existsSync(join(gitDir, 'MERGE_HEAD')) ? 'merge' : existsSync(join(gitDir, 'rebase-merge')) || existsSync(join(gitDir, 'rebase-apply')) ? 'rebase' : null;
  return { path, ...parseStatus(status.out), remote: remote !== '', ...(base && { base }), busy };
}

/** What Git knows about the folder. With `fetch`, it first asks the place it publishes to. */
export async function gitState(root: string, { fetch = false } = {}): Promise<GitState> {
  const repos = await repositories(root);
  if (repos.length === 0) {
    return { git: false, repos: [], offline: false };
  }
  let offline = false;
  if (fetch) {
    const fetched = await Promise.all(repos.map((r) => run(join(root, r), ['fetch', '--quiet', '--no-tags'], 30_000)));
    offline = fetched.some((f) => !f.ok);
  }
  const states = await Promise.all(repos.map((r) => repoState(root, r)));
  // The content folder first: the order they are published in.
  const found = states.filter((s): s is GitRepoState => s !== null).sort((a, b) => Number(a.path === '') - Number(b.path === ''));
  return { git: found.some((s) => s.path === ''), repos: found, offline };
}

/** Say what went wrong in words that don't need Git to understand. */
export function explain(what: string, r: Ran): string {
  if (r.late) {
    return `${what}: it took too long and was stopped. Perhaps Git waits for something, such as the password of a key. Try it once in a terminal.`;
  }
  const text = `${r.err}\n${r.out}`;
  if (/Permission denied|Authentication failed|could not read Username|terminal prompts disabled|Host key verification failed|403/i.test(text)) {
    return `${what}: Git could not sign in. Check that Git on this computer can reach the site's repository, for instance with “git push” in a terminal.`;
  }
  if (/Could not resolve host|unable to access|Network is unreachable|Connection (timed out|refused)|Operation timed out/i.test(text)) {
    return `${what}: the repository could not be reached. Check your internet connection and try again.`;
  }
  if (/Please tell me who you are|user\.email|empty ident/i.test(text)) {
    return `${what}: Git does not know your name yet. Run “git config --global user.name "Your name"” and “git config --global user.email "you@example.com"” in a terminal once.`;
  }
  if (/failed to sign|signing failed|No pinentry/i.test(text)) {
    return `${what}: Git on this computer signs every version, and that did not work. Check that signing works, for instance with “git commit” in a terminal, and try again.`;
  }
  if (/non-fast-forward|fetch first|rejected/i.test(text)) {
    return `${what}: someone else published in the meantime. Try again.`;
  }
  const last = text.split('\n').map((l) => l.trim()).filter(Boolean).filter((l) => !l.startsWith('hint:')).slice(-3).join(' ');
  return `${what}: ${last || 'Git stopped without saying why.'}`;
}

/** The branch a submodule is meant to follow, from the settings or `.gitmodules`. */
export async function submoduleBranch(root: string, path: string, rules: GitRules): Promise<string | null> {
  if (rules.submodule.branch && (!rules.submodule.folder || rules.submodule.folder.replace(/\/+$/, '') === path)) {
    return rules.submodule.branch;
  }
  const modules = await readFile(join(root, '.gitmodules'), 'utf8').catch(() => '');
  for (const block of modules.split(/^\s*\[submodule /m)) {
    if (new RegExp(`^\\s*path\\s*=\\s*${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?\\s*$`, 'm').test(block)) {
      return /^\s*branch\s*=\s*(\S+)\s*$/m.exec(block)?.[1] ?? null;
    }
  }
  return null;
}

/** Put a repository on a branch. A submodule is often on none; a version saved there would be lost. */
export async function onBranch(root: string, now: GitRepoState, rules: GitRules): Promise<GitRepoState> {
  if (now.branch) {
    return now;
  }
  const { path } = now;
  const name = path ? `“${path}”` : 'The site';
  const cwd = join(root, path);
  const branch = path ? await submoduleBranch(root, path, rules) : null;
  if (!branch) {
    throw new GitError(`${name} is not on a branch, so it can't be kept up to date. ${path ? `Set “git.submodule.branch” in the settings, or check out a branch in “${path}”.` : 'Check out a branch first.'}`);
  }
  if (await hasLoose(cwd)) {
    throw new GitError(`${name} has versions that are on no branch. Put them on “${branch}” in a Git program first, so they don't get lost.`);
  }
  const out = await run(cwd, ['checkout', branch]);
  if (!out.ok) {
    throw new GitError(explain(`${name} could not switch to “${branch}”`, out));
  }
  return (await repoState(root, path)) ?? now;
}

/** The files others changed since, as far as the last fetch knows. */
export async function incomingFiles(cwd: string, name: string): Promise<string[]> {
  const diff = await run(cwd, ['diff', '--raw', '--no-renames', '--abbrev=1', '-z', 'HEAD...@{upstream}']);
  if (!diff.ok) {
    throw new GitError(explain(`${name} could not be compared with what is published`, diff));
  }
  const parts = diff.out.split('\0');
  const files: string[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    // Mode 160000 is a content folder that points to another version: that one is done by itself.
    if (!parts[i].slice(1, 14).split(' ').includes('160000')) {
      files.push(parts[i + 1]);
    }
  }
  return files;
}

/** Whether versions were combined here that are not sent yet. Putting those on top of something
 *  newer one by one would ask everything again that was answered already. */
const hasCombined = async (cwd: string) => Number((await run(cwd, ['rev-list', '--merges', '--count', '@{upstream}..HEAD'])).out.trim()) > 0;
const onTop = async (cwd: string) => [...((await hasCombined(cwd)) ? ['merge', '--no-edit'] : ['rebase']), '--autostash', '@{upstream}'];

/** Back to how it was: the person's version is kept, nothing is half combined. */
async function letGo(root: string, path: string): Promise<void> {
  const busy = (await repoState(root, path))?.busy;
  if (busy) {
    await run(join(root, path), [busy, '--abort']);
  }
}

/** Bring in what others published, and nothing else: no version is made of the person's own
 *  changes and nothing is sent. When both changed the same file, nothing is touched at all. */
export async function pull(root: string, rules: GitRules): Promise<{ files: number; state: GitState }> {
  const before = await gitState(root);
  const site = before.repos.find((r) => r.path === '');
  if (!before.git || !site) {
    throw new GitError('This folder is not a Git repository, so there is nowhere to get changes from.');
  }
  if (rules.disabledBranches.includes(site.branch)) {
    throw new GitError(`The settings of this site don't allow syncing on “${site.branch}”.`);
  }
  const wanted = before.repos.filter((r) => r.remote && (!r.path || rules.submodule.pull));
  if (wanted.length === 0) {
    throw new GitError('This folder is not connected to a repository on the internet, so there is nowhere to get changes from.');
  }
  // First look at all of them, so that a problem in one does not leave the site half updated.
  const plan: Array<{ repo: GitRepoState; files: string[] }> = [];
  for (const found of wanted) {
    const { path } = found;
    const name = path ? `“${path}”` : 'The site';
    const cwd = join(root, path);
    if (found.busy || found.changes.some((c) => c.state === 'conflict')) {
      throw new GitError(`${name} is in the middle of combining changes in Git. Finish or cancel that in a terminal or a Git program first.`);
    }
    const fetched = await run(cwd, ['fetch', '--no-tags'], NETWORK);
    if (!fetched.ok) {
      throw new GitError(explain(`${name} could not get the latest changes`, fetched));
    }
    const repo = await onBranch(root, (await repoState(root, path)) ?? found, rules);
    if (!repo.upstream) {
      // The site itself has to be linked; a content folder of its own can be left alone.
      if (!path) {
        throw new GitError(`“${repo.branch}” is not on the internet yet. Publish it once, and then you can get changes from there.`);
      }
      continue;
    }
    const files = await incomingFiles(cwd, name);
    const mine = new Set(repo.changes.filter((c) => c.state !== 'folder').map((c) => c.path));
    const both = files.filter((f) => mine.has(f));
    if (both.length > 0) {
      throw new GitError(
        `${both.length === 1 ? 'A file' : 'Some files'} you changed and did not publish yet also changed elsewhere. Nothing was brought in, and your version is untouched. Combine the two to go on.`,
        both.map((f) => (path ? `${path}/${f}` : f)),
        true,
      );
    }
    plan.push({ repo, files });
  }
  let files = 0;
  for (const { repo, files: incoming } of plan) {
    if (repo.behind === 0) {
      continue;
    }
    const cwd = join(root, repo.path);
    // With versions of its own on this computer, those go on top of what came in.
    const done = await run(cwd, repo.ahead === 0 ? ['merge', '--ff-only', '@{upstream}'] : await onTop(cwd), COMMIT);
    if (!done.ok) {
      const clash = (await run(cwd, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean);
      await letGo(root, repo.path);
      if (clash.length > 0) {
        throw new GitError('A version you kept on this computer and a published one change the same text. Yours is untouched. Combine the two to go on.', clash.map((c) => (repo.path ? `${repo.path}/${c}` : c)), true);
      }
      throw new GitError(explain(`${repo.path ? `“${repo.path}”` : 'The site'} could not take in the latest changes`, done));
    }
    files += incoming.length;
  }
  return { files, state: await gitState(root) };
}

export interface SyncStep {
  /** '' for the site itself. */
  path: string;
  saved: number;
  received: number;
  sent: boolean;
}

/** The changes of a repository that were not chosen. A content folder is never left out by itself. */
const leftOut = (repo: GitRepoState, only?: Set<string>) =>
  only ? repo.changes.filter((c) => c.state !== 'folder' && !only.has(repo.path ? `${repo.path}/${c.path}` : c.path)).map((c) => c.path) : [];

/** Files that stay behind are in the way when others changed them too: found out before anything is done. */
async function checkLeftOut(root: string, repos: GitRepoState[], rules: GitRules, only: Set<string>): Promise<void> {
  const clash: string[] = [];
  for (const repo of repos) {
    const left = new Set(leftOut(repo, only));
    if (left.size === 0 || !repo.remote || !repo.upstream || (repo.path && !rules.submodule.pull)) {
      continue;
    }
    const name = repo.path ? `“${repo.path}”` : 'The site';
    const cwd = join(root, repo.path);
    const fetched = await run(cwd, ['fetch', '--no-tags'], NETWORK);
    if (!fetched.ok) {
      throw new GitError(explain(`${name} could not get the latest changes`, fetched));
    }
    clash.push(...(await incomingFiles(cwd, name)).filter((f) => left.has(f)).map((f) => (repo.path ? `${repo.path}/${f}` : f)));
  }
  if (clash.length > 0) {
    throw new GitError(`Someone else changed ${clash.length === 1 ? 'a file' : 'files'} that you leave out. Nothing was published. Include ${clash.length === 1 ? 'it' : 'them'}, or combine the two versions first.`, clash, true);
  }
}

/** Keep a version of every change, get what others published, and send it on.
 *  With `chosen`, only those files; the others stay as they are in the folder.
 *  With `within`, only these repositories, and the site keeps the content it has: for a review. */
export async function sync(root: string, rules: GitRules, message: string, chosen?: string[], within?: string[]): Promise<{ steps: SyncStep[]; state: GitState }> {
  const before = await gitState(root);
  if (!before.git) {
    throw new GitError('This folder is not a Git repository, so there is nowhere to publish to.');
  }
  const site = before.repos.find((r) => r.path === '')!;
  const repos = before.repos.filter((r) => !within || within.includes(r.path));
  if (repos.includes(site) && rules.disabledBranches.includes(site.branch)) {
    throw new GitError(`The settings of this site don't allow publishing from “${site.branch}”.`);
  }
  const text = message.trim() || rules.commitMessage;
  if (!message.trim() && rules.requiresCommitMessage.includes(site.branch)) {
    throw new GitError('Say what you changed first.');
  }
  const only = chosen && new Set(chosen);
  if (only) {
    await checkLeftOut(root, repos, rules, only);
  }
  const steps: SyncStep[] = [];
  for (const { path } of repos) {
    const name = path ? `“${path}”` : 'The site';
    const cwd = join(root, path);
    // Read again: publishing the content folder changes what the site has to save.
    let now = await repoState(root, path);
    if (!now) {
      continue;
    }
    if (now.busy || now.changes.some((c) => c.state === 'conflict')) {
      throw new GitError(`${name} is in the middle of combining changes in Git. Finish or cancel that in a terminal or a Git program first.`, now.changes.filter((c) => c.state === 'conflict').map((c) => (path ? `${path}/${c.path}` : c.path)));
    }
    now = await onBranch(root, now, rules);
    const step: SyncStep = { path, saved: 0, received: 0, sent: false };
    // A content folder that is not sent on: the site keeps pointing at what others can get.
    const unsent = !path && (within || !rules.submodule.push) ? now.changes.filter((c) => c.state === 'folder').map((c) => c.path) : [];
    const left = [...unsent, ...leftOut(now, only)];
    if (now.changes.length > 0) {
      let staged = await run(cwd, ['add', '-A'], COMMIT);
      // In parts: a command can only be so long.
      for (let i = 0; staged.ok && i < left.length; i += 500) {
        staged = await run(cwd, ['reset', '-q', '--', ...left.slice(i, i + 500)]);
      }
      if (staged.ok) {
        staged = await run(cwd, ['diff', '--cached', '--name-only', '--no-renames', '-z']);
      }
      const files = staged.out.split('\0').filter(Boolean).length;
      const committed = staged.ok && files > 0 ? await run(cwd, ['commit', '-m', text], COMMIT) : staged;
      if (!committed.ok) {
        throw new GitError(explain(`${name} could not keep a version`, committed));
      }
      step.saved = files;
    }
    const pull = path ? rules.submodule.pull : true;
    const push = path ? rules.submodule.push : true;
    if (now.remote && now.upstream && pull) {
      const head = (await run(cwd, ['rev-parse', 'HEAD'])).out.trim();
      // What stays behind was compared with the last fetch, so it goes on with that one.
      const pulled = await run(cwd, left.length > unsent.length ? await onTop(cwd) : (await hasCombined(cwd)) ? ['pull', '--no-rebase', '--ff', '--no-edit', '--no-tags'] : ['pull', '--rebase', '--no-tags'], COMMIT);
      if (!pulled.ok) {
        const clash = (await run(cwd, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean);
        await letGo(root, path);
        if (clash.length > 0) {
          throw new GitError(
            `Someone else changed the same ${clash.length === 1 ? 'file' : 'files'} in ${path ? `“${path}”` : 'the site'}. Your version is kept on this computer; nothing was published. Combine the two, and then publish again.`,
            clash.map((c) => (path ? `${path}/${c}` : c)),
            true,
          );
        }
        throw new GitError(explain(`${name} could not get the latest changes`, pulled));
      }
      const after = (await run(cwd, ['rev-list', '--count', `${head}..HEAD`])).out.trim();
      step.received = Math.max(0, (Number(after) || 0) - 0);
      if (step.saved > 0) {
        // Its own version was put on top again; that one is not something received.
        step.received = Number((await run(cwd, ['rev-list', '--count', `${head}..@{upstream}`])).out.trim()) || 0;
      }
    }
    if (now.remote && push) {
      const fresh = await repoState(root, path);
      if (fresh && fresh.branch && (!fresh.upstream || fresh.ahead > 0)) {
        const remote = await remoteOf(cwd);
        const pushed = await run(cwd, fresh.upstream ? ['push'] : ['push', '-u', remote, fresh.branch], NETWORK);
        if (!pushed.ok) {
          throw new GitError(explain(`${name} could not be published`, pushed));
        }
        step.sent = true;
      }
    }
    steps.push(step);
  }
  return { steps, state: await gitState(root) };
}

/** The repository a file is in, and its path there. */
async function placeOf(root: string, path: string): Promise<{ cwd: string; repo: string; inner: string } | null> {
  const repo = (await repositories(root)).filter((r) => !r || path.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
  return repo === undefined ? null : { cwd: join(root, repo), repo, inner: repo ? path.slice(repo.length + 1) : path };
}

export const VERSIONS = 50;

/** The versions of a file, newest first, also from before it was renamed. */
export async function history(root: string, path: string): Promise<{ git: boolean; versions: FileVersion[] }> {
  const at = await placeOf(root, path);
  if (!at) {
    return { git: false, versions: [] };
  }
  // One more than is shown: the oldest is compared with the one before it.
  const out = await run(at.cwd, ['log', '--follow', '--no-show-signature', `--max-count=${VERSIONS + 1}`, '--format=%x1e%H%x1f%aI%x1f%an%x1f%s%x1f', '--name-status', '-z', 'HEAD', '--', at.inner]);
  let inner = at.inner;
  const versions = out.out.split('\x1e').slice(1).flatMap((record): FileVersion[] => {
    const [commit, when, author, message, rest = ''] = record.split('\x1f');
    const [status = '', from, to] = rest.replace(/^[\0\n]+/, '').split('\0');
    const path = to && /^[RC]/.test(status) ? to : from || inner;
    // Older versions have the name from before.
    inner = /^[RC]/.test(status) && from ? from : path;
    return status.startsWith('D') ? [] : [{ commit, at: when, author, message, path: at.repo ? `${at.repo}/${path}` : path }];
  });
  return { git: true, versions };
}

const LARGE = 1_000_000;

/** The text of a file as it was in a version. Null when it was not there. */
export async function versionAt(root: string, path: string, commit: string): Promise<string | null> {
  const at = await placeOf(root, path);
  if (!at || !/^[0-9a-f]{40,64}$/.test(commit)) {
    return null;
  }
  const out = await run(at.cwd, ['cat-file', 'blob', `${commit}:${at.inner}`]);
  return out.ok ? out.out : null;
}

/** A change in the folder, next to the version that was last kept. Null when the file did not change. */
export async function changeOf(root: string, path: string): Promise<FileComparison | null> {
  const at = await placeOf(root, path);
  const found = at && (await repoState(root, at.repo))?.changes.find((c) => c.path === at.inner);
  // Only what Git reports as changed: this is not a way to read other files.
  if (!at || !found || found.state === 'folder') {
    return null;
  }
  const size = await run(at.cwd, ['cat-file', '-s', `HEAD:${at.inner}`]);
  const bytes = await readBytes(root, path);
  if (Number(size.out) > LARGE || (bytes?.length ?? 0) > LARGE) {
    return { state: found.state, before: null, after: null, unreadable: 'large' };
  }
  const old = size.ok ? await run(at.cwd, ['cat-file', 'blob', `HEAD:${at.inner}`]) : null;
  const [before, after] = [old?.ok ? old.out : null, bytes && decode(bytes)];
  if (before?.includes('\0') || after?.includes('\0')) {
    return { state: found.state, before: null, after: null, unreadable: 'binary' };
  }
  return { state: found.state, before, after };
}

/** Put a changed or deleted file back as it was last kept. */
export async function undoChange(root: string, path: string): Promise<GitState> {
  const at = await placeOf(root, path);
  const found = at && (await repoState(root, at.repo))?.changes.find((c) => c.path === at.inner);
  if (!at || !found) {
    throw new GitError('This file has no changes any more.');
  }
  if (found.state !== 'changed' && found.state !== 'deleted') {
    throw new GitError('There is no earlier version of this file to go back to.');
  }
  const out = await run(at.cwd, ['checkout', '-q', 'HEAD', '--', at.inner]);
  if (!out.ok) {
    throw new GitError(explain('The change could not be undone', out));
  }
  return gitState(root);
}
