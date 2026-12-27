// Publishing from a folder: what changed since the last version in Git, and sending it on.
// A site can keep its content in a submodule; that one goes first, then the site itself, so
// that the site never points at content that is not there yet.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitChange, GitRepoState, GitRules, GitState } from '../core/types';
import { gitBinary, repositories } from './files';

/** Publishing could not be done. The message is for the person. */
export class GitError extends Error {
  constructor(message: string, readonly paths: string[] = []) {
    super(message);
  }
}

interface Ran {
  ok: boolean;
  out: string;
  err: string;
  /** Stopped because it took too long. */
  late?: boolean;
}

const LOCAL = 60_000;
const NETWORK = 180_000;
/** Keeping a version can run the site's own checks, or wait for someone to unlock their key. */
const COMMIT = 10 * 60_000;

function run(cwd: string, args: string[], timeout = LOCAL): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(
      gitBinary(),
      // A folder's own settings can name a program to watch it: not run, as nobody was asked.
      // A pull in the site must not move the content folder on its own: that one is done first.
      ['-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'core.quotepath=false', ...args],
      // Never wait for a password in a terminal nobody sees; never open an editor.
      { cwd, timeout, maxBuffer: 50_000_000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', LC_ALL: 'C' } },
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

async function repoState(root: string, path: string): Promise<GitRepoState | null> {
  const cwd = join(root, path);
  const status = await run(cwd, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  if (!status.ok) {
    return null;
  }
  const [remote, dir] = await Promise.all([run(cwd, ['remote']), run(cwd, ['rev-parse', '--absolute-git-dir'])]);
  const gitDir = dir.out.trim();
  const busy = !gitDir ? null : existsSync(join(gitDir, 'MERGE_HEAD')) ? 'merge' : existsSync(join(gitDir, 'rebase-merge')) || existsSync(join(gitDir, 'rebase-apply')) ? 'rebase' : null;
  return { path, ...parseStatus(status.out), remote: remote.out.trim() !== '', busy };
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
function explain(what: string, r: Ran): string {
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
async function submoduleBranch(root: string, path: string, rules: GitRules): Promise<string | null> {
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
async function onBranch(root: string, now: GitRepoState, rules: GitRules): Promise<GitRepoState> {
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
  // Versions that are on no branch would be left behind by switching, where nobody finds them.
  const loose = await run(cwd, ['rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes']);
  if (!loose.ok || Number(loose.out.trim()) > 0) {
    throw new GitError(`${name} has versions that are on no branch. Put them on “${branch}” in a Git program first, so they don't get lost.`);
  }
  const out = await run(cwd, ['checkout', branch]);
  if (!out.ok) {
    throw new GitError(explain(`${name} could not switch to “${branch}”`, out));
  }
  return (await repoState(root, path)) ?? now;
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
    // Mode 160000 is a content folder that points to another version: that one is done by itself.
    const diff = await run(cwd, ['diff', '--raw', '--no-renames', '--abbrev=1', '-z', 'HEAD...@{upstream}']);
    if (!diff.ok) {
      throw new GitError(explain(`${name} could not be compared with what is published`, diff));
    }
    const parts = diff.out.split('\0');
    const files: string[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (!parts[i].slice(1, 14).split(' ').includes('160000')) {
        files.push(parts[i + 1]);
      }
    }
    const mine = new Set(repo.changes.filter((c) => c.state !== 'folder').map((c) => c.path));
    const both = files.filter((f) => mine.has(f));
    if (both.length > 0) {
      throw new GitError(
        `${both.length === 1 ? 'A file' : 'Some files'} you changed and did not publish yet also changed elsewhere. Nothing was brought in, and your version is untouched. Undo your change to ${both.length === 1 ? 'it' : 'them'}, or combine the two in a Git program.`,
        both.map((f) => (path ? `${path}/${f}` : f)),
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
    const done = await run(cwd, repo.ahead === 0 ? ['merge', '--ff-only', '@{upstream}'] : ['rebase', '--autostash', '@{upstream}'], COMMIT);
    if (!done.ok) {
      const clash = (await run(cwd, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean);
      if ((await repoState(root, repo.path))?.busy === 'rebase') {
        await run(cwd, ['rebase', '--abort']);
      }
      if (clash.length > 0) {
        throw new GitError('A version you kept on this computer and a published one change the same text. Yours is untouched. Combine them in a Git program first.', clash.map((c) => (repo.path ? `${repo.path}/${c}` : c)));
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

/** Keep a version of every change, get what others published, and send it on. */
export async function sync(root: string, rules: GitRules, message: string): Promise<{ steps: SyncStep[]; state: GitState }> {
  const before = await gitState(root);
  if (!before.git) {
    throw new GitError('This folder is not a Git repository, so there is nowhere to publish to.');
  }
  const site = before.repos.find((r) => r.path === '')!;
  if (rules.disabledBranches.includes(site.branch)) {
    throw new GitError(`The settings of this site don't allow publishing from “${site.branch}”.`);
  }
  const text = message.trim() || rules.commitMessage;
  if (!message.trim() && rules.requiresCommitMessage.includes(site.branch)) {
    throw new GitError('Say what you changed first.');
  }
  const steps: SyncStep[] = [];
  for (const { path } of before.repos) {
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
    const unsent = !path && !rules.submodule.push ? now.changes.filter((c) => c.state === 'folder').map((c) => c.path) : [];
    if (now.changes.length > 0) {
      const added = await run(cwd, ['add', '-A'], COMMIT);
      if (added.ok && unsent.length > 0) {
        await run(cwd, ['reset', '-q', '--', ...unsent]);
      }
      const committed = added.ok ? await run(cwd, ['commit', '-m', text], COMMIT) : added;
      if (!committed.ok && !/nothing to commit/i.test(committed.out)) {
        throw new GitError(explain(`${name} could not keep a version`, committed));
      }
      step.saved = committed.ok ? now.changes.length - unsent.length : 0;
    }
    const pull = path ? rules.submodule.pull : true;
    const push = path ? rules.submodule.push : true;
    if (now.remote && now.upstream && pull) {
      const head = (await run(cwd, ['rev-parse', 'HEAD'])).out.trim();
      const pulled = await run(cwd, ['pull', '--rebase', '--no-tags'], COMMIT);
      if (!pulled.ok) {
        const clash = (await run(cwd, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean);
        const rebasing = (await repoState(root, path))?.busy === 'rebase';
        if (rebasing) {
          // Back to how it was: the person's version is kept, nothing is half combined.
          await run(cwd, ['rebase', '--abort']);
        }
        if (clash.length > 0) {
          throw new GitError(
            `Someone else changed the same ${clash.length === 1 ? 'file' : 'files'} in ${path ? `“${path}”` : 'the site'}. Your version is kept on this computer; nothing was published. Combine them in a Git program, then publish again.`,
            clash.map((c) => (path ? `${path}/${c}` : c)),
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
        const remote = (await run(cwd, ['remote'])).out.split('\n')[0].trim();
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
