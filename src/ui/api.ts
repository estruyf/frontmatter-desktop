import type { Preferences } from '../core/preferences';
import { basename, isInside } from '../core/paths';
import type { BranchList, CombineState, FileChange, FileComparison, FileVersion, GitState, MediaMeta, Need, PageFile, Settled, SettingsInfo, Site, SiteAnswer } from '../core/types';
import { forgetAll } from './remember';

export interface Repo {
  owner: string;
  name: string;
  private: boolean;
  canPush: boolean;
  pushedAt: string | null;
  /** A folder on this computer: its name and where it is. */
  title?: string;
  folder?: string;
  /** The site has an icon of its own to show. */
  icon?: boolean;
}
export interface RepoList {
  repos: Repo[];
  installed: boolean;
  installUrl: string;
  user: { login: string; name: string | null };
  /** Set by the desktop app, where sites are folders. `canPick`: it can show a folder dialog. */
  local?: { version: string; /** The site that opens when the app starts. */ startWith: string | null; canPick: boolean; /** Where a new site goes, unless they choose another place. */ parent: string };
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly conflicts: string[] = [], readonly draft?: string, readonly setup = false, readonly clash = false) {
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
  const body = (await res.json().catch(() => ({}))) as { error?: string; conflicts?: string[]; draft?: string; setup?: boolean; stale?: string; clash?: boolean };
  if (res.status === 401 && !retried && (await refresh(body.stale).catch(() => false))) {
    return call(url, init, true);
  }
  if (!res.ok) {
    throw new ApiError(body.error ?? `Something went wrong (${res.status}).`, res.status, body.conflicts, body.draft, body.setup, body.clash);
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

export const post = <T>(url: string, body: unknown, signal?: AbortSignal) =>
  call<T>(url, { signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const getRepos = () => call<RepoList>('/api/repos');
/** What the app needs on this computer. `quick`: only whether the programs are there. */
export const getNeeds = (quick = false) => call<{ seen: boolean; platform: string; items: Need[] }>(`/api/local/needs${quick ? '?quick=1' : ''}`);
export const savePreferences = (change: Partial<Preferences>) => post<Preferences>('/api/local/preferences', change);
export const needsSeen = () => post('/api/local/needs-seen', {});
export const setGitName = (name: string, email: string) => post('/api/local/git-name', { name, email });
export const installGit = () => post('/api/local/git-install', {});
export interface SignIn {
  code: string;
  url: string;
  done: boolean;
  error: string;
}
export const signInToGitHub = {
  start: () => post<SignIn>('/api/local/github', {}),
  status: () => call<SignIn>('/api/local/github'),
  stop: () => post('/api/local/github-stop', {}),
};
/** Show the site's folder, or a file in it, in Finder or what this computer has for that. */
export const showInFolder = (ref: Ref, path?: string) => post('/api/local/show', { ...place(ref), path });
/** Open a PDF in the program this computer has for it. */
export const openPdf = (ref: Ref, path: string) => post('/api/local/show', { ...place(ref), path, open: true });
export const openTerminal = (ref: Ref, app: string) => post('/api/local/terminal', { ...place(ref), app });
/** Add a folder on this computer to the list. Without one, the app asks which. */
export const openFolder = (folder?: string) => post<{ id: string | null }>('/api/local/open', { folder });
/** Say that the site's own code may run in this app. */
export const trustFolder = (ref: Ref) => post('/api/local/trust', { ...place(ref), trusted: true });
/** Ask for a folder, without opening it. */
export const pickFolder = () => post<{ folder: string | null }>('/api/local/pick', {});
/** Ask for a file or folder of the site. The answer is its path in the site. */
export const choosePath = (ref: Ref, kind: 'file' | 'folder', from: string, extensions?: string[]) => post<{ path: string | null }>('/api/local/choose', { ...place(ref), kind, from, extensions });
/** Rename or move a page's file, or the folder it is the index of. */
export const movePage = (ref: Ref, from: string, to: string) => post<{ ok: true }>('/api/local/move', { ...place(ref), from, to });
/** Take the title, alt text and caption of an image over to another one. */
export const copyMediaMeta = (ref: Ref, from: string, to: string) => post<{ ok: true }>('/api/local/media-meta', { ...place(ref), from, to });
export const setMediaMeta = (ref: Ref, path: string, meta: MediaMeta) => post<{ ok: true }>('/api/local/media-meta', { ...place(ref), path, meta });
/** Put an image in another folder. The pages that show it follow. */
export const moveMedia = (ref: Ref, path: string, folder: string) => post<{ path: string; changed: string[] }>('/api/local/media-rename', { ...place(ref), path, name: '', folder });
/** The pages and data files that show each image. */
export const getUses = (ref: Ref, paths: string[]) => post<Record<string, string[]>>('/api/local/media-uses', { ...place(ref), paths });
export const renameMedia = (ref: Ref, path: string, name: string) => post<{ path: string; changed: string[] }>('/api/local/media-rename', { ...place(ref), path, name });
/** Pages with these words in their text, with a piece of it. */
export const searchText = (ref: Ref, q: string) => call<Record<string, string>>(`/api/local/search?${query(ref, { q })}`);
/** Change the site's own list of tags, categories or other terms. Without `from`, `to` is added. */
export const saveTerms = (ref: Ref, kind: string, from: string[], to: string | null) => post('/api/local/terms', { ...place(ref), kind, from, to });
export const addTerms = (ref: Ref, kind: string, add: string[]) => post('/api/local/terms', { ...place(ref), kind, from: [], to: '', add });
export const checkLinks = (urls: string[]) => post<Record<string, 'ok' | 'gone' | 'unsure'>>('/api/local/links', { urls });
export const pinPage = (ref: Ref, path: string, pinned: boolean) => post<{ pins: string[] }>('/api/local/pin', { ...place(ref), path, pinned });
export const createSite = (site: { kind: 'blog' | 'empty'; title: string; parent: string }) => post<{ id: string }>('/api/local/create', site);
export const cloneSite = (address: string, parent: string, signal?: AbortSignal) => post<{ id: string }>('/api/local/clone', { address, parent }, signal);
export const getScript = (ref: Ref, path: string) => call<{ sha: string; text: string }>(`/api/local/script?${query(ref, { path })}`);
export const saveScript = (ref: Ref, path: string, baseSha: string | null, text: string) => post<{ sha: string }>('/api/local/script', { ...place(ref), path, baseSha, text });
/** Open this site when the app starts; null for the first screen. */
export const startWith = (id: string | null) => post('/api/local/start-with', { id });
export const siteIconUrl = (id: string) => `/api/local/icon?${new URLSearchParams({ repo: id })}`;
export const forgetFolder = (id: string) => post('/api/local/forget', { id });
/** What Git knows about a folder on this computer. `fetch` also asks where it publishes to. */
export const getGit = (ref: Ref, fetch = false) => call<GitState>(`/api/git?${query(ref, fetch ? { fetch: '1' } : {})}`);
export const getBranches = (ref: Ref, fetch = false) => call<BranchList[]>(`/api/git/branches?${query(ref, fetch ? { fetch: '1' } : {})}`);
/** `keep`: what to call a version of the changes that stays on the branch it leaves. Without it they go along. */
export const switchBranch = (ref: Ref, to: { path: string; name: string; create: boolean; keep: string | null }) => post<GitState>('/api/git/switch', { ...place(ref), ...to });
export interface SyncStep {
  path: string;
  saved: number;
  received: number;
  sent: boolean;
}
/** Bring in what others published. Changes made here stay as they are, and are not sent. */
export const pullGit = (ref: Ref) => post<{ files: number; state: GitState }>('/api/git/pull', place(ref));
/** What was changed here and elsewhere, and settling that. */
export const getClashes = (ref: Ref) => post<CombineState>('/api/git/clashes', place(ref));
export const combineGit = (ref: Ref, key: string, files: Settled[]) => post<{ state: GitState }>('/api/git/combine', { ...place(ref), key, files });
/** `only`: the files to publish. The others stay as they are in the folder. */
export const syncGit = (ref: Ref, message: string, only?: string[]) => post<{ steps: SyncStep[]; state: GitState }>('/api/git/sync', { ...place(ref), message, only });
export const getHistory = (ref: Ref, path: string) => call<{ git: boolean; versions: FileVersion[] }>(`/api/git/history?${query(ref, { path })}`);
export const getVersion = ({ path, commit }: FileVersion, ref: Ref) => call<{ text: string }>(`/api/git/version?${query(ref, { path, commit })}`).then((v) => v.text);
export const getChange = (ref: Ref, path: string) => call<FileComparison>(`/api/git/change?${query(ref, { path })}`);
/** Put a changed or deleted file back as it was last kept. */
export const undoChange = (ref: Ref, path: string) => post<GitState>('/api/git/undo', { ...place(ref), path });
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

/** AI help in the desktop app, through a command-line tool of the person's own. */
export interface AiState {
  tools: Array<{ id: string; name: string; found: boolean; version?: string; reason?: string }>;
  /** The tool in use; null when none is installed. */
  tool: string | null;
  /** What was chosen for that tool. */
  chosen: Partial<Record<AiKind, string>>;
}
export type AiKind = 'model' | 'mode' | 'level';
export interface AiOffers {
  models?: AiChoices;
  modes?: AiChoices;
  levels?: AiChoices;
}
export interface AiChoices {
  current?: string;
  options: Array<{ id: string; name: string; description?: string }>;
}
export interface AiDiff {
  path: string;
  oldText: string | null;
  newText: string;
}
export type AiEvent = { n: number } & (
  | { type: 'text' | 'thought'; text: string }
  | { type: 'tool'; callId: string; title: string; kind: string; status: string; diffs?: AiDiff[] }
  | { type: 'plan'; entries: Array<{ content: string; status: string }> }
  | { type: 'permission'; requestId: string; title: string; options: Array<{ id: string; name: string; kind: string }>; diffs?: AiDiff[] }
  | ({ type: 'write'; applied: boolean } & AiDiff)
  | { type: 'done'; stopReason: string }
  | { type: 'error'; message: string }
);
export const getAi = (again = false) => call<AiState>(`/api/ai${again ? '?again=1' : ''}`);
export const getOffers = () => call<AiOffers & { tool: string }>('/api/ai/offers');
/** Without `tool`, it is for the one in use. */
export const chooseAi = (choice: Partial<Record<AiKind | 'tool', string>>) => post('/api/ai/prefs', choice);
/** `long`: a question that takes a tool more time than a title does. */
export const askAi = (ref: Ref, prompt: string, long = false, signal?: AbortSignal) => post<{ text: string }>('/api/ai/ask', { ...place(ref), prompt, long }, signal);
export const chat = {
  open: (ref: Ref, mode?: string) => post<{ id: string; tool: string; toolId: string } & AiOffers>('/api/ai/chat/open', { ...place(ref), mode }),
  send: (id: string, prompt: string, path: string, text: string) => post('/api/ai/chat/send', { id, prompt, path, text }),
  events: (id: string, after: number) => call<{ events: AiEvent[]; next: number; busy: boolean; closed: boolean } & AiOffers>(`/api/ai/chat/events?${new URLSearchParams({ id, after: String(after) })}`),
  answer: (id: string, requestId: string, optionId: string | null) => post('/api/ai/chat/answer', { id, requestId, optionId }),
  cancel: (id: string) => post('/api/ai/chat/cancel', { id }),
  choose: (id: string, kind: AiKind, value: string) => post<AiOffers>('/api/ai/chat/choose', { id, kind, value }),
  close: (id: string) => post('/api/ai/chat/close', { id }),
};

/** A request holds 60 MB, of which some is for the text around the files. */
const GROUP = 40_000_000;

/** Save any number of files. One save holds 50, so more go one after the other. `onSaved` is
 *  called for every group: when a later one fails, the ones before it are saved. */
export async function saveAll(site: Site, files: FileChange[], message: string, onSaved: (files: FileChange[], shas: Record<string, string>) => void): Promise<void> {
  let group: FileChange[] = [];
  let size = 0;
  const send = async () => {
    const now = group;
    [group, size] = [[], 0];
    onSaved(now, (await saveFiles(site, now, message)).shas);
  };
  for (const f of files) {
    const own = (f.base64 ?? f.content ?? '').length;
    if (group.length > 0 && (group.length === 50 || size + own > GROUP)) {
      await send();
    }
    group.push(f);
    size += own;
  }
  if (group.length > 0) {
    await send();
  }
}
