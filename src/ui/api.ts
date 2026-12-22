import { isInside } from '../core/paths';
import type { FileChange, Site } from '../core/types';

export interface Repo {
  owner: string;
  name: string;
  private: boolean;
  canPush: boolean;
  pushedAt: string | null;
}
export interface RepoList {
  repos: Repo[];
  installed: boolean;
  installUrl: string;
  user: { login: string; name: string | null };
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly conflicts: string[] = []) {
    super(message);
  }
}

/** Refresh tokens work once, so tabs take turns. */
async function refresh(stale?: string): Promise<boolean> {
  const run = async () =>
    (await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stale }) })).ok;
  return navigator.locks ? await navigator.locks.request('fm-refresh', run) : await run();
}

async function call<T>(url: string, init?: RequestInit, retried = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError('No connection. Your changes are still here; try again when you are back online.', 0);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; conflicts?: string[]; stale?: string };
  if (res.status === 401 && !retried && (await refresh(body.stale).catch(() => false))) {
    return call(url, init, true);
  }
  if (!res.ok) {
    throw new ApiError(body.error ?? `Something went wrong (${res.status}).`, res.status, body.conflicts);
  }
  return body as T;
}

export interface Ref {
  owner: string;
  repo: string;
  branch?: string;
}
const query = (ref: Ref, more: Record<string, string> = {}) =>
  new URLSearchParams({ owner: ref.owner, repo: ref.repo, ...(ref.branch ? { branch: ref.branch } : {}), ...more }).toString();
const place = ({ owner, repo, branch }: Ref) => ({ owner, repo, branch });

/** The repository a file is in: the site's own, or the one behind a submodule. */
function locate(site: Site, path: string): Ref & { path: string } {
  const m = site.mounts.find((x) => isInside(x.path, path));
  return m ? { owner: m.owner, repo: m.repo, branch: m.branch, path: path.slice(m.path.length + 1) } : { ...place(site), path };
}

export const post = <T>(url: string, body: unknown) =>
  call<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const getRepos = () => call<RepoList>('/api/repos');
export const getSite = (ref: Ref) => call<Site>(`/api/site?${query(ref)}`);
export function getPage(site: Site, path: string) {
  const at = locate(site, path);
  return call<{ sha: string; text: string }>(`/api/page?${query(at, { path: at.path })}`);
}
export function assetUrl(site: Site, path: string, sha: string) {
  const { owner, repo, path: inner } = locate(site, path);
  return `/api/asset?${query({ owner, repo }, { path: inner, sha })}`;
}
export const saveFiles = (site: Site, files: FileChange[], message: string) =>
  post<{ commitSha: string; shas: Record<string, string>; warning?: string }>('/api/commit', { ...place(site), files, message });
export const signOut = () => fetch('/api/auth/logout', { method: 'POST' }).then(() => location.assign('/'));

export const workspaceGet = <T>(site: Site, action: string, more: Record<string, string> = {}) => call<T>(`/api/workspace/${action}?${query(place(site), more)}`);
export const workspacePost = <T>(site: Site, action: string, body: object = {}) => post<T>(`/api/workspace/${action}`, { ...body, ...place(site) });
