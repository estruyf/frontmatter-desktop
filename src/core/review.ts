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
  /** The branch the site is made from, and the one the folder is on. */
  base: string;
  branch: string;
  /** GitHub's own tool on this computer, which opens a review and knows how it goes. */
  tool: 'ok' | 'missing' | 'signin';
  pull: Pull | null;
  /** Where to open or see it by hand. Only when the folder is on another branch than the base. */
  link: string;
  /** GitHub could not be asked. */
  problem?: string;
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
