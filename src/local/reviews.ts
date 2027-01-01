// The reviews of a site: what waits, what is different in one, and answering it. Nothing of a
// review is put in the folder: Git gets its versions, and they are read from there.

import { execFile } from 'node:child_process';
import { holdOf, type Merged, mergeWay, readRemarks, readReview, type ReviewDetail, type ReviewList } from '../core/review';
import type { FileComparison, GitChange } from '../core/types';
import { gitBinary } from './files';
import { GitError, remoteOf, run } from './git';
import { gh, newContent, openTogether, type Place, placesFor, type Ran, said, type Tools, pointToContent } from './review';

const FIELDS = 'number,title,url,state,author,isDraft,headRefName,baseRefName,updatedAt,reviewDecision,latestReviews,reviewRequests,statusCheckRollup,mergeable,headRefOid,isCrossRepository';
const LARGE = 1_000_000;
const SHA = /^[0-9a-f]{40,64}$/;
const STATE: Record<string, GitChange['state']> = { A: 'new', D: 'deleted' };

type Raw = Record<string, unknown>;

/** The repository a review is in: `part` is a content folder, or '' for the site itself. */
async function find(root: string, part: string, tools: Tools): Promise<Place & { places: Place[] }> {
  const places = await placesFor(root, tools);
  const place = places.find((p) => p.path === part);
  if (!place) {
    throw new GitError('This review could not be found.');
  }
  return { ...place, places };
}
const reason = (ran: Ran) => (ran.tool === 'missing' ? 'GitHub’s own tool is not on this computer.' : ran.tool === 'signin' ? 'GitHub’s own tool is not signed in.' : said(ran));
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
  const places = await placesFor(root, tools);
  const link = `https://github.com/${places.at(-1)!.repo}/pulls`;
  const [me, fresh, ...lists] = await Promise.all([
    whoAmI(tools, root),
    places.length > 1 ? newContent(root, places) : null,
    ...places.map((p) => gh(tools, p.cwd, ['pr', 'list', '--repo', p.repo, '--state', 'open', '--limit', '100', '--json', FIELDS])),
  ]);
  const wrong = lists.find((l) => !l.ok);
  if (wrong && wrong.tool !== 'ok') {
    return { tool: wrong.tool, link, items: [] };
  }
  const items = lists.flatMap((l, i) => (l.ok ? read<Raw[]>(l).map((p) => readReview(p, me.ok ? me.out.trim() : '', places[i].path)) : []));
  return {
    tool: 'ok', link, items: items.sort((a, b) => b.updated.localeCompare(a.updated)),
    ...(wrong && { problem: reason(wrong) }), ...(fresh && fresh.parts.length > 0 && { behind: fresh.parts.map((p) => p.path) }),
  };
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

/** Where a file of a content folder is in the site. */
const inSite = (part: string, path: string) => (part ? `${part}/${path}` : path);
const inPart = (part: string, path: string) => (!part ? path : path.startsWith(`${part}/`) ? path.slice(part.length + 1) : '');

export async function reviewDetail(root: string, given: number, tools: Tools = {}, part = ''): Promise<ReviewDetail> {
  const number = numbered(given);
  const place = await find(root, part, tools);
  const { repo, cwd, places } = place;
  const [pull, inline, me, about] = await Promise.all([
    gh(tools, cwd, ['pr', 'view', number, '--repo', repo, '--json', `${FIELDS},body,comments,reviews,mergeStateStatus,baseRefOid`]),
    gh(tools, cwd, ['api', `repos/${repo}/pulls/${number}/comments?per_page=100`]),
    whoAmI(tools, cwd),
    gh(tools, cwd, ['repo', 'view', repo, '--json', 'viewerPermission']),
  ]);
  const raw = read<Raw>(pull);
  const item = readReview(raw, me.ok ? me.out.trim() : '', part);
  const [seen, together] = await Promise.all([
    compare(cwd, item.number, item.into, item.head, String(raw.baseRefOid ?? '')),
    item.outside ? [] : openTogether(tools, places, places.find((p) => p.path === part)!, item.branch),
  ]);
  const first = !part && together.find((t) => t.part);
  return {
    ...item, ...seen, files: seen.files.map((f) => ({ ...f, path: inSite(part, f.path) })), text: String(raw.body ?? ''),
    remarks: readRemarks(raw, inline.ok ? read(inline) : []).map((r) => (r.path === undefined ? r : { ...r, path: inSite(part, r.path) })), together,
    mayMerge: about.ok && ['WRITE', 'MAINTAIN', 'ADMIN'].includes(String(read<Raw>(about).viewerPermission)),
    hold: holdOf(raw, item) || (first ? `Its content, #${first.number} in “${first.part}”, has to go in first.` : ''),
  };
}

const blob = (root: string, commit: string, path: string) =>
  new Promise<Buffer | null>((resolve) => {
    execFile(gitBinary(), ['cat-file', 'blob', `${commit}:${path}`], { cwd: root, encoding: 'buffer', maxBuffer: 50_000_000, windowsHide: true, timeout: 60_000 }, (error, out) => resolve(error ? null : out));
  });

/** One file as it was and as it would be. The path is checked before. */
export async function reviewFile(root: string, from: string, to: string, path: string, part = '', tools: Tools = {}): Promise<FileComparison | null> {
  if (!SHA.test(from) || !SHA.test(to)) {
    return null;
  }
  const [cwd, inner] = [part ? (await find(root, part, tools)).cwd : root, inPart(part, path)];
  if (!inner) {
    return null;
  }
  const [before, after] = await Promise.all([from, to].map((c) => blob(cwd, c, inner)));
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
export async function reviewAsset(root: string, commit: string, path: string, part = '', tools: Tools = {}): Promise<Buffer | null> {
  const inner = inPart(part, path);
  return SHA.test(commit) && inner ? blob(part ? (await find(root, part, tools)).cwd : root, commit, inner) : null;
}

/** It is open, and nothing was added since it was looked at. */
async function stillThat(tools: Tools, cwd: string, repo: string, number: string, head: string): Promise<void> {
  const now = read<Raw>(await gh(tools, cwd, ['pr', 'view', number, '--repo', repo, '--json', 'headRefOid,state']));
  if (now.state !== 'OPEN') {
    throw new GitError('This review is closed already.');
  }
  if (now.headRefOid !== head) {
    throw new GitError('Something was added to it since you opened it. Look at that first.');
  }
}

/** Say yes, ask for something else, or only say something. It is about the version that was looked at. */
export async function answerReview(root: string, { number: given, part = '', head, answer, text }: { number: number; part?: string; head: string; answer: string; text: string }, tools: Tools = {}): Promise<void> {
  const number = numbered(given);
  const event = { approved: 'APPROVE', changes: 'REQUEST_CHANGES', comment: 'COMMENT' }[answer];
  if (!event) {
    throw new GitError('Choose what to answer first.');
  }
  if (event !== 'APPROVE' && !text.trim()) {
    throw new GitError(event === 'COMMENT' ? 'Write something first.' : 'Say what has to change first.');
  }
  const { repo, cwd } = await find(root, part, tools);
  await stillThat(tools, cwd, repo, number, head);
  const done = await gh(tools, cwd, ['api', '--method', 'POST', `repos/${repo}/pulls/${number}/reviews`, '-f', `commit_id=${head}`, '-f', `event=${event}`, '-f', `body=${text.trim()}`]);
  if (!done.ok) {
    throw new GitError(`GitHub did not take the answer: ${reason(done)}`);
  }
}

/** Say something about one line of a file, or answer what was said there. */
export async function commentReview(root: string, { number: given, part = '', head, path, line, side, answers, text }: { number: number; part?: string; head: string; path: string; line: number; side: string; answers?: number; text: string }, tools: Tools = {}): Promise<void> {
  const number = numbered(given);
  if (!text.trim()) {
    throw new GitError('Write something first.');
  }
  const { repo, cwd } = await find(root, part, tools);
  const to = `repos/${repo}/pulls/${number}/comments`;
  if (answers !== undefined) {
    const done = await gh(tools, cwd, ['api', '--method', 'POST', `${to}/${numbered(answers)}/replies`, '-f', `body=${text.trim()}`]);
    if (!done.ok) {
      throw new GitError(`GitHub did not take the answer: ${reason(done)}`);
    }
    return;
  }
  const inner = inPart(part, path);
  if (!inner || !Number.isInteger(line) || line < 1) {
    throw new GitError('This line could not be found.');
  }
  await stillThat(tools, cwd, repo, number, head);
  const done = await gh(tools, cwd, ['api', '--method', 'POST', to, '-f', `commit_id=${head}`, '-f', `path=${inner}`, '-F', `line=${line}`, '-f', `side=${side === 'before' ? 'LEFT' : 'RIGHT'}`, '-f', `body=${text.trim()}`]);
  if (!done.ok) {
    throw new GitError(/\b422\b/.test(done.err) ? 'GitHub only takes comments on lines that changed, and it sees no change here. Use “What do you think?” instead.' : `GitHub did not take the comment: ${reason(done)}`);
  }
}

/** Whether this version may run here. A review from a copy of the repository can be from anyone. */
export async function headToRun(root: string, given: number, head: string, tools: Tools = {}, part = ''): Promise<void> {
  const number = numbered(given);
  const { repo, cwd } = await find(root, part, tools);
  const now = read<Raw>(await gh(tools, cwd, ['pr', 'view', number, '--repo', repo, '--json', 'headRefOid,isCrossRepository']));
  if (now.isCrossRepository !== false) {
    throw new GitError('This review comes from a copy of the repository, which anyone can make. The app does not run code from there.');
  }
  if (!SHA.test(head) || now.headRefOid !== head) {
    throw new GitError('Something was added to it since you opened it. Look at that first.');
  }
  const here = async () => (await run(cwd, ['cat-file', '-e', `${head}^{commit}`])).ok;
  if (!(await here())) {
    // The other half of a review is not read before it runs.
    await run(cwd, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--refmap=', await remoteOf(cwd), `refs/pull/${number}/head`], 60_000);
    if (!(await here())) {
      throw new GitError('The changes could not be read from GitHub with Git, so they can’t run here.');
    }
  }
}

/** Put it on the branch it is for. GitHub refuses when something was added since `head`. Once all
 *  that was sent together is in, the site is pointed to the new content. */
export async function mergeReview(root: string, given: number, head: string, tools: Tools = {}, part = ''): Promise<Merged> {
  const number = numbered(given);
  if (!SHA.test(head)) {
    throw new GitError('This review could not be found.');
  }
  const { repo, cwd, places, base } = await find(root, part, tools);
  const about = read<Raw>(await gh(tools, cwd, ['pr', 'view', number, '--repo', repo, '--json', 'headRefName,baseRefName']));
  const place = places.find((p) => p.path === part)!;
  const together = places.length > 1 ? await openTogether(tools, places, place, String(about.headRefName)) : [];
  const first = !part && together.find((t) => t.part);
  if (first) {
    throw new GitError(`Its content, #${first.number} in “${first.part}”, has to go in first.`);
  }
  const way = mergeWay(read<Raw>(await gh(tools, cwd, ['repo', 'view', repo, '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed,viewerDefaultMergeMethod'])));
  const done = await gh(tools, cwd, ['pr', 'merge', number, '--repo', repo, `--${way}`, '--match-head-commit', head]);
  if (!done.ok) {
    throw new GitError(`GitHub did not merge it: ${reason(done)}`);
  }
  // Some repositories put it in a queue, and merge it a bit later.
  const now = await gh(tools, cwd, ['pr', 'view', number, '--repo', repo, '--json', 'state']);
  const merged = !now.ok || read<Raw>(now).state === 'MERGED';
  if (!merged || places.length === 1 || about.baseRefName !== base) {
    return { merged };
  }
  // It is in, whatever comes of the rest.
  return { merged, content: together.length > 0 ? null : await pointToContent(root, tools).catch((e: Error) => ({ how: 'failed' as const, problem: e.message })) };
}
