// Saving a page without publishing it. A draft is a branch with the published site plus this
// page and its new images. Every save adds a commit on top, so nothing is ever overwritten.

import { DRAFTS, draftBranch, type DraftInfo, draftMessage, readDraftMessage } from '../core/drafts';
import type { FileChange } from '../core/types';
import { base, branchHead, checkUnchanged, currentShas, GitHubError, gh, graphql, post, raw, readText, refPath, treeEntries } from './github';

/** Someone saved a newer draft of this page. */
export class NewerDraftError extends Error {
  constructor(readonly commit: string) {
    super('A newer draft of this page was saved in the meantime.');
  }
}

export interface FoundDraft extends DraftInfo {
  commit: string;
  text: string;
}

const MAX_DRAFTS = 100;

/** The drafts in a repository for one branch. Those equal to `published` are done. */
export async function listDrafts(token: string, owner: string, repo: string, branch: string, published?: Map<string, string>): Promise<{ drafts: FoundDraft[]; more: boolean }> {
  type Refs = { data?: { repository: { refs: { pageInfo: { hasNextPage: boolean }; nodes: Array<{ target: { oid?: string; history?: { nodes: Array<{ message: string }> } } }> } } | null }; errors?: Array<{ message: string }> };
  const res = await post<Refs>(token, '/graphql', {
    // A few commits back, for when someone added their own commit to the branch.
    query: `query($owner: String!, $name: String!, $prefix: String!) { repository(owner: $owner, name: $name) { refs(refPrefix: $prefix, first: ${MAX_DRAFTS}) { pageInfo { hasNextPage } nodes { target { ... on Commit { oid history(first: 10) { nodes { message } } } } } } } }`,
    variables: { owner, name: repo, prefix: `refs/heads/${DRAFTS}` },
  });
  if (!res.data?.repository || res.errors?.length) {
    throw new GitHubError(`GitHub could not list the drafts: ${res.errors?.[0]?.message ?? 'no data'}`, 502);
  }
  const { nodes, pageInfo } = res.data.repository.refs;
  const found = nodes.flatMap(({ target }) => {
    const info = target.history?.nodes.map((c) => readDraftMessage(c.message)).find((d) => d !== null);
    return info && target.oid && info.branch === branch ? [{ ...info, commit: target.oid }] : [];
  });
  if (found.length === 0) {
    return { drafts: [], more: false };
  }
  const blobs = await graphql<{ oid: string; text: string | null; isTruncated: boolean }>(
    token, owner, repo, found.map((d) => `${d.commit}:${d.path}`), 'String!',
    found.map((_, i) => `b${i}: object(expression: $s${i}) { ... on Blob { oid text isTruncated } }`),
  );
  const drafts: FoundDraft[] = [];
  for (const [i, d] of found.entries()) {
    const blob = blobs[`b${i}`];
    if (blob?.oid && blob.oid !== published?.get(d.path)) {
      drafts.push({ ...d, text: blob.text !== null && !blob.isTruncated ? blob.text : await readText(token, owner, repo, blob.oid) });
    }
  }
  return { drafts, more: pageInfo.hasNextPage };
}

/** One draft with everything needed to go on editing it. */
export async function readDraft(token: string, owner: string, repo: string, branch: string, path: string) {
  const draft = (await listDrafts(token, owner, repo, branch)).drafts.find((d) => d.path === path);
  if (!draft) {
    return null;
  }
  const shas = draft.images.length > 0 ? await currentShas(token, owner, repo, draft.commit, draft.images) : [];
  return {
    commit: draft.commit,
    text: draft.text,
    base: draft.base ? { sha: draft.base, text: await readText(token, owner, repo, draft.base) } : null,
    images: draft.images.flatMap((p, i) => (shas[i] ? [{ path: p, sha: shas[i] }] : [])),
  };
}

const headOf = (token: string, owner: string, repo: string, name: string) =>
  branchHead(token, owner, repo, name).catch((e) => {
    if (e instanceof GitHubError && e.status === 404) {
      return null;
    }
    throw e;
  });

/** Save a draft. `known` is the draft commit the edits build on; null when there was none.
 *  The page must still be based on the published version, just like when publishing. */
export async function saveDraft(token: string, owner: string, repo: string, branch: string, page: FileChange, images: FileChange[], known: string | null, title: string) {
  const root = base(owner, repo);
  const name = await draftBranch(branch, page.path);
  const [head, current] = await Promise.all([branchHead(token, owner, repo, branch), headOf(token, owner, repo, name)]);
  await checkUnchanged(token, owner, repo, head, [page, ...images]);
  if (current && current !== known) {
    // A draft that was published but not cleaned up is nobody's work anymore.
    const [left] = await currentShas(token, owner, repo, current, [page.path]);
    if (left !== page.baseSha) {
      throw new NewerDraftError(current);
    }
  }
  const [tree, parent] = await Promise.all([treeEntries(token, root, [page, ...images]), gh<{ tree: { sha: string } }>(token, `${root}/git/commits/${head}`)]);
  const newTree = await post<{ sha: string }>(token, `${root}/git/trees`, { base_tree: parent.tree.sha, tree });
  const message = draftMessage(title, { path: page.path, branch, base: page.baseSha, images: images.map((i) => i.path) });
  const { sha: commit } = await post<{ sha: string }>(token, `${root}/git/commits`, { message, tree: newTree.sha, parents: current ? [current, head] : [head] });
  try {
    if (current) {
      await post(token, `${root}/git/refs/heads/${refPath(name)}`, { sha: commit, force: false }, 'PATCH');
    } else {
      await post(token, `${root}/git/refs`, { ref: `refs/heads/${name}`, sha: commit });
    }
  } catch (e) {
    // Someone else saved this draft, or removed it, in the same second.
    const now = e instanceof GitHubError && e.status === 422 ? await headOf(token, owner, repo, name) : null;
    throw now && now !== current ? new NewerDraftError(now) : e;
  }
  return { commit };
}

/** Remove a draft, unless someone saved a newer one than `known`. */
export async function removeDraft(token: string, owner: string, repo: string, branch: string, path: string, known: string) {
  const name = await draftBranch(branch, path);
  const current = await headOf(token, owner, repo, name);
  if (current && current !== known) {
    throw new NewerDraftError(current);
  }
  if (current) {
    await raw(token, `${base(owner, repo)}/git/refs/heads/${refPath(name)}`, { method: 'DELETE' });
  }
}
