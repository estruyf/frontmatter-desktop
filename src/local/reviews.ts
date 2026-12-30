// The reviews of a site: what waits, what is different in one, and answering it. Nothing of a
// review is put in the folder: Git gets its versions, and they are read from there.

import { execFile } from 'node:child_process';
import { holdOf, mergeWay, readRemarks, readReview, type ReviewDetail, type ReviewList } from '../core/review';
import type { FileComparison, GitChange } from '../core/types';
import { gitBinary } from './files';
import { GitError, gitState, remoteOf, run } from './git';
import { gh, type Place, placeOf, type Ran, type Tools } from './review';

const FIELDS = 'number,title,url,state,author,isDraft,headRefName,baseRefName,updatedAt,reviewDecision,latestReviews,reviewRequests,statusCheckRollup,mergeable,headRefOid,isCrossRepository';
const LARGE = 1_000_000;
const SHA = /^[0-9a-f]{40,64}$/;
const STATE: Record<string, GitChange['state']> = { A: 'new', D: 'deleted' };

type Raw = Record<string, unknown>;

async function find(root: string): Promise<Place> {
  const place = await placeOf(root, await gitState(root));
  if (typeof place === 'string') {
    throw new GitError(place);
  }
  return place;
}
const reason = (ran: Ran) => (ran.tool === 'missing' ? 'GitHub’s own tool is not on this computer.' : ran.tool === 'signin' ? 'GitHub’s own tool is not signed in.' : ran.err.split('\n').pop()?.slice(0, 300) || 'GitHub did not answer.');
function read<T>(ran: Ran): T {
  if (!ran.ok) {
    throw new GitError(reason(ran));
  }
  try {
    return JSON.parse(ran.out) as T;
  } catch {
    throw new GitError('GitHub’s tool gave an answer that can’t be read.');
  }
}
const whoAmI = (tools: Tools, root: string) => gh(tools, root, ['api', 'user', '--jq', '.login']);

/** Everything that is open, the last one that changed first. */
export async function listReviews(root: string, tools: Tools = {}): Promise<ReviewList> {
  const { repo } = await find(root);
  const link = `https://github.com/${repo}/pulls`;
  const [asked, me] = await Promise.all([gh(tools, root, ['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '100', '--json', FIELDS]), whoAmI(tools, root)]);
  if (!asked.ok) {
    return { tool: asked.tool, link, items: [], ...(asked.tool === 'ok' && { problem: reason(asked) }) };
  }
  return { tool: 'ok', link, items: read<Raw[]>(asked).map((p) => readReview(p, me.ok ? me.out.trim() : '')).sort((a, b) => b.updated.localeCompare(a.updated)) };
}

/** Get the versions of a review, without any name for them in the repository. */
async function compare(root: string, number: number, into: string, head: string, known: string): Promise<Pick<ReviewDetail, 'files' | 'from' | 'unseen'>> {
  const remote = await remoteOf(root);
  const none = { files: [], from: '', unseen: 'The changes could not be read from GitHub with Git. You can still see them there.' };
  if (!SHA.test(head)) {
    return none;
  }
  const [tip] = await Promise.all([
    // GitHub's own idea of where the branch is can be old.
    run(root, ['ls-remote', remote, `refs/heads/${into}`], 30_000),
    run(root, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--refmap=', remote, `refs/pull/${number}/head`, `refs/heads/${into}`], 60_000),
  ]);
  for (const base of [tip.out.split(/\s/)[0], known]) {
    const from = SHA.test(base) ? (await run(root, ['merge-base', base, head])).out.trim() : '';
    const diff = from && (await run(root, ['diff', '--raw', '--no-renames', '--abbrev=1', '-z', from, head]));
    if (diff && diff.ok) {
      const parts = diff.out.split('\0');
      const files: ReviewDetail['files'] = [];
      for (let i = 0; i + 1 < parts.length; i += 2) {
        files.push({ path: parts[i + 1], state: parts[i].slice(1, 14).split(' ').includes('160000') ? 'folder' : STATE[parts[i].split(' ')[4]] ?? 'changed' });
      }
      return { files, from };
    }
  }
  return none;
}

const numbered = (n: number) => {
  if (!Number.isInteger(n) || n < 1) {
    throw new GitError('This review could not be found.');
  }
  return String(n);
};

export async function reviewDetail(root: string, given: number, tools: Tools = {}): Promise<ReviewDetail> {
  const number = numbered(given);
  const { repo } = await find(root);
  const [pull, inline, me, about] = await Promise.all([
    gh(tools, root, ['pr', 'view', number, '--repo', repo, '--json', `${FIELDS},body,comments,reviews,mergeStateStatus,baseRefOid`]),
    gh(tools, root, ['api', `repos/${repo}/pulls/${number}/comments?per_page=100`]),
    whoAmI(tools, root),
    gh(tools, root, ['repo', 'view', repo, '--json', 'viewerPermission']),
  ]);
  const raw = read<Raw>(pull);
  const item = readReview(raw, me.ok ? me.out.trim() : '');
  const seen = await compare(root, item.number, item.into, item.head, String(raw.baseRefOid ?? ''));
  return {
    ...item, ...seen, text: String(raw.body ?? ''), remarks: readRemarks(raw, inline.ok ? read(inline) : []),
    mayMerge: about.ok && ['WRITE', 'MAINTAIN', 'ADMIN'].includes(String(read<Raw>(about).viewerPermission)), hold: holdOf(raw, item),
  };
}

const blob = (root: string, commit: string, path: string) =>
  new Promise<Buffer | null>((resolve) => {
    execFile(gitBinary(), ['cat-file', 'blob', `${commit}:${path}`], { cwd: root, encoding: 'buffer', maxBuffer: 50_000_000, windowsHide: true, timeout: 60_000 }, (error, out) => resolve(error ? null : out));
  });

/** One file as it was and as it would be. The path is checked before. */
export async function reviewFile(root: string, from: string, to: string, path: string): Promise<FileComparison | null> {
  if (!SHA.test(from) || !SHA.test(to)) {
    return null;
  }
  const [before, after] = await Promise.all([from, to].map((c) => blob(root, c, path)));
  if (!before && !after) {
    return null;
  }
  const state = !before ? 'new' : !after ? 'deleted' : 'changed';
  if ((before?.length ?? 0) > LARGE || (after?.length ?? 0) > LARGE) {
    return { state, before: null, after: null, unreadable: 'large' };
  }
  return before?.includes(0) || after?.includes(0) ? { state, before: null, after: null, unreadable: 'binary' } : { state, before: before?.toString('utf8') ?? null, after: after?.toString('utf8') ?? null };
}
/** A picture in one of the two versions. */
export const reviewAsset = (root: string, commit: string, path: string) => (SHA.test(commit) ? blob(root, commit, path) : Promise.resolve(null));

/** Say yes, ask for something else, or only say something. It is about the version that was looked at. */
export async function answerReview(root: string, { number: given, head, answer, text }: { number: number; head: string; answer: string; text: string }, tools: Tools = {}): Promise<void> {
  const number = numbered(given);
  const event = { approved: 'APPROVE', changes: 'REQUEST_CHANGES', comment: 'COMMENT' }[answer];
  if (!event) {
    throw new GitError('Choose what to answer first.');
  }
  if (event !== 'APPROVE' && !text.trim()) {
    throw new GitError(event === 'COMMENT' ? 'Write something first.' : 'Say what has to change first.');
  }
  const { repo } = await find(root);
  const now = read<Raw>(await gh(tools, root, ['pr', 'view', number, '--repo', repo, '--json', 'headRefOid,state']));
  if (now.state !== 'OPEN') {
    throw new GitError('This review is closed already.');
  }
  if (now.headRefOid !== head) {
    throw new GitError('Something was added to it since you opened it. Look at that first.');
  }
  const done = await gh(tools, root, ['api', '--method', 'POST', `repos/${repo}/pulls/${number}/reviews`, '-f', `commit_id=${head}`, '-f', `event=${event}`, '-f', `body=${text.trim()}`]);
  if (!done.ok) {
    throw new GitError(`GitHub did not take the answer: ${reason(done)}`);
  }
}

/** Whether this version may run here. A review from a copy of the repository can be from anyone. */
export async function headToRun(root: string, given: number, head: string, tools: Tools = {}): Promise<void> {
  const number = numbered(given);
  const { repo } = await find(root);
  const now = read<Raw>(await gh(tools, root, ['pr', 'view', number, '--repo', repo, '--json', 'headRefOid,isCrossRepository']));
  if (now.isCrossRepository !== false) {
    throw new GitError('This review comes from a copy of the repository, which anyone can make. The app does not run code from there.');
  }
  if (!SHA.test(head) || now.headRefOid !== head) {
    throw new GitError('Something was added to it since you opened it. Look at that first.');
  }
  if (!(await run(root, ['cat-file', '-e', `${head}^{commit}`])).ok) {
    throw new GitError('The changes could not be read from GitHub with Git, so they can’t run here.');
  }
}

/** Put it on the branch it is for. GitHub refuses when something was added since `head`. True: it is in. */
export async function mergeReview(root: string, given: number, head: string, tools: Tools = {}): Promise<boolean> {
  const number = numbered(given);
  if (!SHA.test(head)) {
    throw new GitError('This review could not be found.');
  }
  const { repo } = await find(root);
  const way = mergeWay(read<Raw>(await gh(tools, root, ['repo', 'view', repo, '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed,viewerDefaultMergeMethod'])));
  const done = await gh(tools, root, ['pr', 'merge', number, '--repo', repo, `--${way}`, '--match-head-commit', head]);
  if (!done.ok) {
    throw new GitError(`GitHub did not merge it: ${reason(done)}`);
  }
  // Some repositories put it in a queue, and merge it a bit later.
  const now = await gh(tools, root, ['pr', 'view', number, '--repo', repo, '--json', 'state']);
  return !now.ok || read<Raw>(now).state === 'MERGED';
}
