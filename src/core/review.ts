// Having changes looked at before they are online: a pull request on GitHub, in words that don't
// need Git. A review is a branch with a pull request; see `src/local/review.ts` for what is done.

import { branchName, branchProblem } from './branches';
import type { GitChange } from './types';

export interface Pull {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'merged' | 'closed';
  /** What the people who looked at it say together. */
  answer: 'approved' | 'changes' | 'waiting';
  /** Who said so, by their names on GitHub. */
  by: string[];
  comments: number;
  /** What runs on GitHub for it, such as building the site. Null: nothing does. */
  checks: 'passing' | 'failing' | 'running' | null;
  /** Someone else changed the same text in the meantime. */
  clash: boolean;
  /** The last version GitHub has of it. */
  head: string;
}

export interface ReviewState {
  /** Whether this site can have reviews. */
  possible: boolean;
  /** Why not, for someone who asked for them. */
  why?: string;
  /** The setting is on, and it can be done. */
  on: boolean;
  /** The branch the site is made from, and the one the folder is on. With a review in more than
   *  one repository, these and the rest are about the first of `parts` that has one. */
  base: string;
  branch: string;
  /** That branch is on GitHub. */
  sent: boolean;
  /** GitHub's own tool on this computer, which opens a review and knows how it goes. */
  tool: 'ok' | 'missing' | 'signin';
  pull: Pull | null;
  /** Where to open or see it by hand. Only when the folder is on another branch than the base. */
  link: string;
  /** GitHub could not be asked. */
  problem?: string;
  /** The site, and before it each content folder that is a repository of its own. */
  parts: ReviewPart[];
}
export interface ReviewPart extends Pick<ReviewState, 'base' | 'branch' | 'sent' | 'tool' | 'pull' | 'link' | 'problem'> {
  /** '' for the site itself. */
  path: string;
}

/** What was sent from more than one repository is one review for who sent it. */
export function asOne(parts: ReviewPart[]): Omit<ReviewState, 'possible' | 'on' | 'why'> {
  const going = parts.filter((p) => p.branch !== p.base);
  const lead = going.find((p) => p.pull?.state === 'open') ?? going[0] ?? parts.at(-1)!;
  const { base, branch, link } = lead;
  const pulls = going.flatMap((p) => p.pull ?? []);
  const open = pulls.filter((p) => p.state === 'open');
  const count = open.length > 0 ? open : pulls;
  const has = (what: (p: Pull) => boolean) => count.some(what);
  const missing = going.find((p) => !p.pull);
  const problem = going.find((p) => p.problem)?.problem;
  return {
    base, branch, sent: going.length > 0 ? going.every((p) => p.sent) : lead.sent, parts,
    link: missing?.link || link, tool: going.find((p) => p.tool !== 'ok')?.tool ?? 'ok', ...(problem && { problem }),
    // One that still has to be opened comes first: the rest is there already.
    pull: !lead.pull || missing ? null : {
      ...lead.pull,
      answer: has((p) => p.answer === 'changes') ? 'changes' : count.every((p) => p.answer === 'approved') ? 'approved' : 'waiting',
      by: [...new Set(count.filter((p) => p.answer === (has((x) => x.answer === 'changes') ? 'changes' : 'approved')).flatMap((p) => p.by))],
      comments: count.reduce((n, p) => n + p.comments, 0),
      checks: has((p) => p.checks === 'failing') ? 'failing' : has((p) => p.checks === 'running') ? 'running' : has((p) => p.checks === 'passing') ? 'passing' : null,
      clash: has((p) => p.clash),
    },
  };
}

/** A review in an address. Each repository counts for itself, so a number alone is not enough. */
export const reviewId = (part: string, number: number) => (part ? `${number}@${part}` : String(number));
export function readReviewId(id: string | undefined): { part: string; number: number } | null {
  const [, number, part = ''] = /^(\d+)(?:@(.+))?$/.exec(id ?? '') ?? [];
  return Number(number) > 0 ? { part, number: Number(number) } : null;
}

/** `owner/name` of an address at GitHub, or null. */
export function gitHubRepo(address: string): string | null {
  const found = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@(?:ssh\.)?github\.com(?::\d+)?[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(address.trim());
  return found && `${found[1]}/${found[2]}`;
}

/** GitHub's page to open a review by hand. It leads to the review when there is one. */
export const compareUrl = (repo: string, base: string, branch: string, title = '', body = '') => {
  const name = (b: string) => b.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${repo}/compare/${name(base)}...${name(branch)}?${new URLSearchParams({ expand: '1', ...(title && { title }), ...(body && { body }) })}`;
};

/** A name nobody uses yet, from what someone says they changed. */
export function reviewBranch(title: string, existing: string[]): string {
  const slug = branchName(title.replace(/[/\\]/g, ' ')).slice(0, 50).replace(/[-.]+$/, '') || 'changes';
  // With a branch that is called “review”, Git can't have one inside it.
  for (const start of ['review/', 'review-']) {
    for (let n = 1; n < 100; n++) {
      const name = `${start}${slug}${n > 1 ? `-${n}` : ''}`;
      if (!branchProblem(name, existing)) {
        return name;
      }
    }
  }
  return `review-${slug}-${Date.now()}`;
}

const DID: Partial<Record<GitChange['state'], string>> = { new: 'Add', deleted: 'Remove' };
/** What to call it when nobody says what changed. */
export function reviewTitle(changes: Array<{ name: string; state: GitChange['state'] }>, branch = ''): string {
  if (changes.length === 0) {
    return branch ? `Changes from ${branch}` : 'Changes to the site';
  }
  const did = changes.every((c) => c.state === changes[0].state) ? DID[changes[0].state] ?? 'Change' : 'Change';
  return `${did} “${changes[0].name}”${changes.length > 1 ? ` and ${changes.length - 1} more` : ''}`;
}

type Raw = Record<string, unknown>;
const list = (v: unknown) => (Array.isArray(v) ? (v as Raw[]) : []);

/** What `gh pr list --json` says about one. */
export function readPull(raw: Raw): Pull {
  const said = list(raw.latestReviews).map((r) => ({ state: r.state, name: String((r.author as Raw | null)?.login ?? '') }));
  const asked = said.filter((r) => r.state === 'CHANGES_REQUESTED');
  const approved = said.filter((r) => r.state === 'APPROVED');
  // GitHub only decides where the repository asks for approval. Elsewhere it is what people said.
  const answer = raw.reviewDecision === 'CHANGES_REQUESTED' || asked.length > 0 ? 'changes' : raw.reviewDecision === 'APPROVED' || (!raw.reviewDecision && approved.length > 0) ? 'approved' : 'waiting';
  // One that runs has a status and then a conclusion; one from another service only a state.
  const checks = list(raw.statusCheckRollup).map((c) => String((c.status && c.status !== 'COMPLETED' ? 'PENDING' : c.conclusion) || c.state || 'PENDING'));
  return {
    number: Number(raw.number), title: String(raw.title ?? ''), url: String(raw.url ?? ''),
    state: raw.state === 'MERGED' ? 'merged' : raw.state === 'CLOSED' ? 'closed' : 'open',
    answer, by: (answer === 'changes' ? asked : answer === 'approved' ? approved : []).map((r) => r.name).filter(Boolean),
    comments: list(raw.comments).length + list(raw.reviews).filter((r) => r.state === 'COMMENTED').length,
    checks: checks.length === 0 ? null : checks.some((c) => /FAIL|ERROR|TIMED_OUT|CANCELLED|ACTION_REQUIRED/.test(c)) ? 'failing' : checks.some((c) => /PENDING|EXPECTED/.test(c)) ? 'running' : 'passing',
    clash: raw.mergeable === 'CONFLICTING', head: String(raw.headRefOid ?? ''),
  };
}

/** One in the list of reviews. */
export interface ReviewItem extends Pull {
  /** The content folder it is about, or '' for the site itself. */
  part: string;
  author: string;
  /** Opened by whoever looks at it now. */
  mine: boolean;
  /** Nobody else has to do something first: it waits for whoever looks at it now. */
  forMe: boolean;
  /** Its writer says that it is not finished. */
  draft: boolean;
  /** From a copy of the repository, which anyone can make. */
  outside: boolean;
  branch: string;
  into: string;
  updated: string;
}
export interface ReviewList {
  tool: ReviewState['tool'];
  problem?: string;
  /** The reviews on GitHub itself. */
  link: string;
  items: ReviewItem[];
  /** Content folders with something new that the site does not use yet. */
  behind?: string[];
}
/** Pointing the site to the content that is online now. */
export interface ContentUse {
  /** `same`: it did already. `review`: that has to be reviewed too, at `url`. `failed`: see `problem`. */
  how: 'same' | 'done' | 'review' | 'failed';
  url?: string;
  problem?: string;
}
export interface Merged {
  /** False when GitHub does it a bit later. */
  merged: boolean;
  /** Only for a site with its content in a repository of its own. Null: the rest is not in yet. */
  content?: ContentUse | null;
}
/** The other half of a review: what was sent from another repository at the same time. */
export interface Together {
  part: string;
  number: number;
  title: string;
  head: string;
}

/** Something that someone said. */
export interface Remark {
  by: string;
  at: string;
  text: string;
  answer?: 'approved' | 'changes';
  /** About one line of a file. `line` is null when that line is gone. */
  path?: string;
  line?: number | null;
  /** `before`: about a line that goes away. */
  side?: 'before' | 'after';
  /** What GitHub knows it by, and the first one of the conversation it is in. */
  id?: number;
  answers?: number;
}
export interface ReviewDetail extends ReviewItem {
  text: string;
  remarks: Remark[];
  files: Array<{ path: string; state: GitChange['state'] }>;
  /** The two versions that are compared. */
  from: string;
  /** Why the files can't be shown. */
  unseen?: string;
  /** Whether whoever looks may merge here, and if so what is in the way of it. */
  mayMerge: boolean;
  hold: string;
  together: Together[];
}

const login = (v: unknown) => String((v as Raw | null)?.login ?? '');

/** `me`: the name on GitHub of whoever looks. */
export function readReview(raw: Raw, me: string, part = ''): ReviewItem {
  const pull = readPull(raw);
  const author = login(raw.author);
  const mine = !!me && author === me;
  const asked = list(raw.reviewRequests).some((r) => r.login === me);
  const answered = list(raw.latestReviews).some((r) => login(r.author) === me && (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED'));
  return { ...pull, part, author, mine, draft: raw.isDraft === true, outside: raw.isCrossRepository === true, forMe: !mine && raw.isDraft !== true && (asked || !answered), branch: String(raw.headRefName ?? ''), into: String(raw.baseRefName ?? ''), updated: String(raw.updatedAt ?? '') };
}

/** What people said about it as a whole, and `inline`: about a line. The oldest first. */
export function readRemarks(raw: Raw, inline: unknown): Remark[] {
  const whole = list(raw.comments).map((c): Remark => ({ by: login(c.author), at: String(c.createdAt ?? ''), text: String(c.body ?? '') }));
  const answers = list(raw.reviews).map((r): Remark => ({ by: login(r.author), at: String(r.submittedAt ?? ''), text: String(r.body ?? ''), ...(r.state === 'APPROVED' ? { answer: 'approved' as const } : r.state === 'CHANGES_REQUESTED' ? { answer: 'changes' as const } : {}) }));
  const lines = list(inline).map((c): Remark => ({ by: login(c.user), at: String(c.created_at ?? ''), text: String(c.body ?? ''), path: String(c.path ?? ''), line: typeof c.line === 'number' ? c.line : null, side: c.side === 'LEFT' ? 'before' : 'after', ...(typeof c.id === 'number' && { id: c.id }), ...(typeof c.in_reply_to_id === 'number' && { answers: c.in_reply_to_id }) }));
  return [...whole, ...answers, ...lines].filter((r) => r.text.trim() || r.answer).sort((a, b) => a.at.localeCompare(b.at));
}

/** Why it can't be merged yet, or ''. */
export function holdOf(raw: Raw, { draft, clash, answer, into }: ReviewItem): string {
  if (draft) {
    return 'It is not finished yet: it is a draft on GitHub.';
  }
  if (clash) {
    return `Someone else changed the same text on “${into}”. That has to be settled first.`;
  }
  if (raw.mergeStateStatus === 'BEHIND') {
    return `“${into}” changed since. It has to be brought up to date on GitHub first.`;
  }
  if (raw.mergeStateStatus === 'BLOCKED') {
    return answer === 'changes' ? 'Changes were asked for, so it can’t go in yet.' : raw.reviewDecision === 'REVIEW_REQUIRED' ? 'It needs an approval first.' : 'The rules of the repository don’t allow it yet, such as a check that has to go well.';
  }
  return '';
}

/** The way to merge that this person used last there, when the repository allows it. */
export function mergeWay(raw: Raw): 'merge' | 'squash' | 'rebase' {
  const ways = ([['merge', raw.mergeCommitAllowed], ['squash', raw.squashMergeAllowed], ['rebase', raw.rebaseMergeAllowed]] as const).filter(([, may]) => may === true).map(([way]) => way);
  return ways.find((w) => w === String(raw.viewerDefaultMergeMethod).toLowerCase()) ?? ways[0] ?? 'merge';
}
