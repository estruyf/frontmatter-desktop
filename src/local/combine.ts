// When a page was changed here and elsewhere: what the two versions are, and making one of
// them. Looking changes no file. Everything that was here is put back when a step fails.

import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { CombineFile, CombineState, GitRepoState, GitRules, GitState, Settled } from '../core/types';
import { decode, readBytes, removeFile, writeBytes } from './files';
import { COMMIT, explain, GitError, gitState, incomingFiles, NETWORK, onBranch, pull, repoState, run } from './git';

const LARGE = 1_000_000;
const inside = (repo: string, path: string) => (repo ? `${repo}/${path}` : path);

/** What was found in one repository. */
interface Found {
  repo: GitRepoState;
  head: string;
  theirs: string;
  files: CombineFile[];
  /** Files with changes here that are in no version yet, by their path in the repository. */
  loose: string[];
  /** Content folders, with the versions that the two point at. */
  folders: Array<{ path: string; versions: string[] }>;
}

interface Stage {
  mode: string;
  sha: string;
}

/** What Git can't combine by itself, without doing it: three versions for every path. */
async function tryMerge(cwd: string, name: string, theirs: string): Promise<{ tree: string; clashes: Map<string, Stage[]> }> {
  const out = await run(cwd, ['merge-tree', '--write-tree', '-z', 'HEAD', theirs]);
  const [tree, ...rest] = out.out.split('\0');
  if (!/^[0-9a-f]{40,64}$/.test(tree)) {
    throw new GitError(/usage|unknown option|not a git command/i.test(out.err) ? 'Git on this computer is too old to combine versions here. Update it to 2.38 or later, and try again.' : explain(`${name} could not be compared with what is published`, out));
  }
  const clashes = new Map<string, Stage[]>();
  for (const line of rest) {
    const [, mode, sha, stage, path] = /^(\d+) ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(line) ?? [];
    if (!path) {
      // After the files there are only messages.
      break;
    }
    const stages = clashes.get(path) ?? [];
    stages[Number(stage)] = { mode, sha };
    clashes.set(path, stages);
  }
  return { tree, clashes };
}

type Text = { text: string | null; unreadable?: 'binary' | 'large' };
const readable = (text: string): Text => (/[\0\uFFFD]/.test(text) ? { text: null, unreadable: 'binary' } : { text });

/** `what`: a version of a file as Git names it. */
async function blob(cwd: string, what: string | undefined): Promise<Text> {
  const size = what ? await run(cwd, ['cat-file', '-s', what]) : null;
  if (!what || !size?.ok) {
    return { text: null };
  }
  return Number(size.out) > LARGE ? { text: null, unreadable: 'large' } : readable((await run(cwd, ['cat-file', 'blob', what])).out);
}

async function look(root: string, rules: GitRules, fetch: boolean): Promise<Found[]> {
  const { repos } = await gitState(root);
  const out: Found[] = [];
  for (const { path, remote } of repos) {
    if (!remote || (path && !rules.submodule.pull)) {
      continue;
    }
    const name = path ? `“${path}”` : 'The site';
    const cwd = join(root, path);
    if (fetch) {
      const fetched = await run(cwd, ['fetch', '--no-tags'], NETWORK);
      if (!fetched.ok) {
        throw new GitError(explain(`${name} could not get the latest changes`, fetched));
      }
    }
    const found = await repoState(root, path);
    if (!found) {
      continue;
    }
    if (found.busy || found.changes.some((c) => c.state === 'conflict')) {
      throw new GitError(`${name} is in the middle of combining changes in another program. Finish or cancel that there first.`);
    }
    const repo = await onBranch(root, found, rules);
    if (!repo.upstream || repo.behind === 0) {
      continue;
    }
    const [head, theirs] = await Promise.all(['HEAD', '@{upstream}'].map(async (r) => (await run(cwd, ['rev-parse', r])).out.trim()));
    const incoming = new Set(await incomingFiles(cwd, name));
    const changed = repo.changes.filter((c) => c.state !== 'folder').map((c) => c.path);
    const { tree, clashes } = repo.ahead > 0 ? await tryMerge(cwd, name, theirs) : { tree: theirs, clashes: new Map<string, Stage[]>() };
    const folders = [...clashes].filter(([, stages]) => stages.some((s) => s?.mode === '160000'));
    const pages = [...clashes].filter(([p]) => !folders.some(([f]) => f === p));
    const loose = changed.filter((p) => incoming.has(p) || clashes.has(p));
    const files: CombineFile[] = [];
    for (const [p, stages] of [...pages, ...loose.filter((p) => !clashes.has(p)).map((p) => [p, null] as const)]) {
      const bytes = loose.includes(p) ? await readBytes(root, inside(path, p)) : null;
      const mine: Text = !loose.includes(p) ? await blob(cwd, stages?.[2]?.sha) : !bytes ? { text: null } : bytes.length > LARGE ? { text: null, unreadable: 'large' } : readable(decode(bytes));
      const [was, other] = await Promise.all(stages ? [blob(cwd, stages[1]?.sha), blob(cwd, stages[3]?.sha)] : [blob(cwd, `HEAD:${p}`), blob(cwd, `${tree}:${p}`)]);
      const unreadable = mine.unreadable ?? other.unreadable ?? was.unreadable;
      const [by, at] = (await run(cwd, ['log', '-1', '--no-show-signature', '--format=%an%x1f%aI', `HEAD..${theirs}`, '--', p])).out.trim().split('\x1f');
      files.push({ path: inside(path, p), ...(unreadable ? { before: null, mine: null, theirs: null, unreadable } : { before: was.text, mine: mine.text, theirs: other.text }), ...(at && { by: { name: by, at } }) });
    }
    out.push({ repo, head, theirs, files, loose, folders: folders.map(([p, stages]) => ({ path: p, versions: [stages[2]?.sha, stages[3]?.sha].filter(Boolean) })) });
  }
  return out;
}

/** The content of the files here is part of it: they can be changed while someone chooses. */
async function keyOf(root: string, found: Found[]): Promise<string> {
  const hash = createHash('sha1');
  for (const { repo, head, theirs, loose } of found) {
    hash.update(JSON.stringify([repo.path, head, theirs, loose]));
    for (const p of loose) {
      hash.update((await readBytes(root, inside(repo.path, p))) ?? 'gone');
    }
  }
  return hash.digest('hex');
}

/** The files that were changed here and elsewhere. Nothing in the folder is touched. */
export async function lookCombine(root: string, rules: GitRules): Promise<CombineState> {
  const found = await look(root, rules, true);
  return { key: await keyOf(root, found), files: found.flatMap((f) => f.files), folders: found.flatMap((f) => f.folders.map((p) => inside(f.repo.path, p.path))) };
}

/** Combine as was chosen. Versions that were kept here and not sent stay, with one after them
 *  that has both. Changes in no version yet are still that afterwards. */
export async function applyCombine(root: string, rules: GitRules, key: string, settled: Settled[]): Promise<{ state: GitState }> {
  const found = await look(root, rules, false);
  const answers = new Map(settled.map((s) => [s.path, s]));
  if ((await keyOf(root, found)) !== key || found.some((f) => f.files.some((x) => !answers.has(x.path)))) {
    throw new GitError('Something changed while you were choosing. Look at the two versions again.', [], true);
  }
  for (const one of found) {
    await combineOne(root, one, answers);
  }
  // What did not clash comes in as usual. When that has to wait, this is done all the same.
  const state = await pull(root, rules).then((p) => p.state, () => gitState(root));
  return { state };
}

async function combineOne(root: string, { repo, head, theirs, files, loose, folders }: Found, answers: Map<string, Settled>): Promise<void> {
  if (files.length === 0 && folders.length === 0) {
    return;
  }
  const { path } = repo;
  const cwd = join(root, path);
  const name = path ? `“${path}”` : 'The site';
  for (const f of folders) {
    for (const version of f.versions) {
      if (!(await run(join(cwd, f.path), ['merge-base', '--is-ancestor', version, 'HEAD'])).ok) {
        throw new GitError(`“${inside(path, f.path)}” does not have everything that was published yet, so the site can't point at it. Get the latest of that folder first.`);
      }
    }
  }
  const before = new Map<string, Buffer | null>();
  for (const p of loose) {
    before.set(p, await readBytes(root, inside(path, p)));
  }
  // Also on disk for as long as this takes: a computer can stop halfway.
  const gitDir = (await run(cwd, ['rev-parse', '--absolute-git-dir'])).out.trim();
  const safe = join(gitDir, 'front-matter-before-combining');
  for (const [p, bytes] of before) {
    if (bytes) {
      await mkdir(dirname(join(safe, p)), { recursive: true });
      await writeFile(join(safe, p), bytes);
    }
  }
  const put = (p: string, bytes: Buffer | null) => (bytes ? writeBytes(root, inside(path, p), bytes) : removeFile(root, inside(path, p)));
  const must = async (args: string[], what: string, timeout?: number) => {
    const out = await run(cwd, args, timeout);
    if (!out.ok) {
      throw new GitError(explain(what, out));
    }
    return out;
  };
  const failed = `${name} could not be combined`;
  try {
    // Out of the way, so that Git can bring in theirs.
    for (const p of loose) {
      if ((await run(cwd, ['cat-file', '-e', `HEAD:${p}`])).ok) {
        await must(['checkout', '-q', 'HEAD', '--', p], failed);
      } else {
        await run(cwd, ['reset', '-q', '--', p]);
        await removeFile(root, inside(path, p));
      }
    }
    if (repo.ahead === 0) {
      await must(['merge', '-q', '--ff-only', theirs], failed, COMMIT);
    } else {
      // Changes that were marked for a next version stand in the way of this one.
      await must(['reset', '-q'], failed);
      const merged = await run(cwd, ['merge', '--no-ff', '--no-commit', theirs], COMMIT);
      const open = (await run(cwd, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean);
      const unknown = open.filter((p) => !answers.has(inside(path, p)) && !folders.some((f) => f.path === p));
      if ((!merged.ok && open.length === 0) || unknown.length > 0) {
        throw new GitError(unknown.length > 0 ? `${failed}: ${unknown.join(', ')} could not be compared here. Combine this in a Git program.` : explain(failed, merged));
      }
      for (const p of open) {
        const answer = answers.get(inside(path, p));
        if (!answer) {
          await must(['add', '--', p], failed);
          continue;
        }
        if ('text' in answer) {
          await put(p, Buffer.from(answer.text, 'utf8'));
        } else if (answer.keep === 'mine' && before.has(p)) {
          await put(p, before.get(p)!);
        } else if (!(await run(cwd, ['checkout', '-q', answer.keep === 'mine' ? '--ours' : '--theirs', '--', p])).ok) {
          // That side has no such file.
          await put(p, null);
        }
        // Also one that is gone.
        await must(['add', '-A', '--', p], failed);
        before.delete(p);
      }
      await must(['commit', '-q', '-m', 'Combine with the latest changes'], `${name} could not keep the combined version`, COMMIT);
    }
  } catch (e) {
    if ((await repoState(root, path))?.busy === 'merge') {
      await run(cwd, ['merge', '--abort']);
    }
    for (const p of loose) {
      const bytes = await readBytes(join(safe), p);
      await put(p, bytes);
    }
    if ((await run(cwd, ['rev-parse', 'HEAD'])).out.trim() === head) {
      await rm(safe, { recursive: true, force: true });
    }
    throw e;
  }
  // These were in no version, and still are not: only the file is the combined one now.
  for (const [p, bytes] of before) {
    const answer = answers.get(inside(path, p))!;
    if ('text' in answer) {
      await put(p, Buffer.from(answer.text, 'utf8'));
    } else if (answer.keep === 'mine') {
      await put(p, bytes);
    }
  }
  await rm(safe, { recursive: true, force: true });
}
