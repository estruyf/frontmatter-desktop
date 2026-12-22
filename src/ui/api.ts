import { basename, isInside } from '../core/paths';
import type { FileChange, PageFile, SettingsInfo, Site, SiteAnswer } from '../core/types';
import { forgetAll } from './remember';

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
  constructor(message: string, readonly status: number, readonly conflicts: string[] = [], readonly draft?: string, readonly setup = false) {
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
  const body = (await res.json().catch(() => ({}))) as { error?: string; conflicts?: string[]; draft?: string; setup?: boolean; stale?: string };
  if (res.status === 401 && !retried && (await refresh(body.stale).catch(() => false))) {
    return call(url, init, true);
  }
  if (!res.ok) {
    throw new ApiError(body.error ?? `Something went wrong (${res.status}).`, res.status, body.conflicts, body.draft, body.setup);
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
/** Read a site from GitHub. Pages that are the same as in `kept` are taken from there, as the
 *  same objects, so that nothing is read or drawn again for them. */
export async function getSite(ref: Ref, kept: Site | null = null): Promise<Site> {
  const before = new Map((kept?.pages ?? []).map((p) => [p.sha, p]));
  const next = await post<SiteAnswer>('/api/site', { ...place(ref), known: [...before.keys()] });
  const pages = next.pages.map(({ path, sha, head }): PageFile => {
    const same = before.get(sha);
    return same?.path === path ? same : { path, sha, head: head ?? same!.head };
  });
  const config = kept && JSON.stringify(kept.config) === JSON.stringify(next.config) ? kept.config : next.config;
  return { ...next, config, pages };
}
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
export interface OpenedDraft {
  commit: string;
  text: string;
  base: { sha: string; text: string } | null;
  images: Array<{ path: string; sha: string }>;
}
/** The draft of a page, or null when it is gone. */
export async function getDraft(site: Site, path: string): Promise<OpenedDraft | null> {
  const at = locate(site, path);
  const mount = path.slice(0, path.length - at.path.length);
  try {
    const found = await call<OpenedDraft>(`/api/draft?${query(at, { path: at.path })}`);
    return { ...found, images: found.images.map((i) => ({ ...i, path: mount + i.path })) };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      return null;
    }
    throw e;
  }
}
/** `files` is the page and its new images. */
export async function saveDraft(site: Site, files: FileChange[], known: string | undefined, title: string) {
  const [page, ...images] = files.map((f) => ({ f, at: locate(site, f.path) }));
  const away = images.find(({ at }) => at.owner !== page.at.owner || at.repo !== page.at.repo);
  if (away) {
    throw new ApiError(`This page and “${away.f.path}” are in different repositories, so they can’t be a draft together. Publish the page, or leave out the image.`, 0);
  }
  try {
    return await post<{ commit: string }>('/api/draft', { ...place(page.at), files: [page, ...images].map(({ f, at }) => ({ ...f, path: at.path })), known, title });
  } catch (e) {
    const mount = page.f.path.slice(0, page.f.path.length - page.at.path.length);
    throw e instanceof ApiError ? new ApiError(e.message, e.status, e.conflicts.map((p) => mount + p), e.draft) : e;
  }
}
export function removeDraft(site: Site, path: string, known: string) {
  const at = locate(site, path);
  return call('/api/draft', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...at, known }) });
}
/** The same picture for in a list, where the original would be too heavy. */
export const smallUrl = (url: string) => (url.startsWith('/api/asset?') ? `${url}&size=small` : url);
export async function getAsset(site: Site, path: string, sha: string): Promise<Blob> {
  const res = await fetch(assetUrl(site, path, sha));
  if (!res.ok) {
    throw new ApiError(`“${basename(path)}” could not be read.`, res.status);
  }
  return res.blob();
}
export const getSettings = (ref: Ref) => call<SettingsInfo>(`/api/settings?${query(ref)}`);
export const saveSettings = (ref: Ref, file: Pick<SettingsInfo, 'path' | 'sha'>, text: string, message: string) =>
  post<{ sha: string }>('/api/settings', { ...place(ref), path: file.path, baseSha: file.sha, text, message });
/** Also takes what this browser remembers of the sites with it. */
export const signOut = () => Promise.all([fetch('/api/auth/logout', { method: 'POST' }), forgetAll()]).then(() => location.assign('/'));

export const workspaceGet = <T>(site: Site, action: string, more: Record<string, string> = {}) => call<T>(`/api/workspace/${action}?${query(place(site), more)}`);
export const workspacePost = <T>(site: Site, action: string, body: object = {}) => post<T>(`/api/workspace/${action}`, { ...body, ...place(site) });
