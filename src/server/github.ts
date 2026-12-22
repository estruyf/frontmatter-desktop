// Server-side GitHub client, adapted from worklog-web. Runs only in the API routes, with
// the signed-in user's own token: GitHub decides what they may read and write.
//
// Loading reads the tree once and then only the text it needs, in batches, because a site's
// images are most of its bytes. Saving goes through the Git Data API as one commit.

import { env } from 'cloudflare:workers';
import { allDataFiles, buildConfig, configFiles, findConfigFile, folderFor, localExtends, NoConfigError } from '../core/config';
import { frontMatterHead } from '../core/frontmatter';
import { mediaMeta } from '../core/media';
import { dirname, isInside, isMedia, isWritablePath } from '../core/paths';
import type { DraftFile, FileChange, Mount, SiteAnswer, SiteConfig } from '../core/types';
import { listDrafts } from './drafts';

const api = () => env.GITHUB_API_URL?.replace(/\/$/, '') || 'https://api.github.com';

/** Files per GraphQL query, and queries at a time. */
const BATCH = 100;
const PARALLEL = 6;
/** Above this the list would be slow to load; say so rather than fail halfway. */
export const MAX_PAGES = 3000;
const MAX_PAGE_BYTES = 1_000_000;

export class GitHubError extends Error {
  constructor(message: string, readonly status: number, readonly detail = '') {
    super(message);
  }
}

/** Files that changed on GitHub since they were opened. */
export class ConflictError extends Error {
  constructor(readonly paths: string[]) {
    super('Someone else changed this since you opened it.');
  }
}

export interface RepoSummary {
  owner: string;
  name: string;
  private: boolean;
  canPush: boolean;
  pushedAt: string | null;
}

const headers = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'frontmatter-web',
});

export async function raw(token: string, path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${api()}${path}`, {
    ...init,
    headers: {
      ...headers(token),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let detail = body.slice(0, 300);
    try {
      detail = (JSON.parse(body) as { message?: string }).message ?? detail;
    } catch {
      // Not JSON; keep the text.
    }
    // GitHub also uses 403 for this, which otherwise means no access.
    throw new GitHubError(friendly(res, detail, path, init?.method), isLimited(res, detail) ? 429 : res.status, detail);
  }
  return res;
}

const isLimited = (res: Response, detail: string) =>
  res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(detail)));

function friendly(res: Response, detail: string, path?: string, method = 'GET'): string {
  if (isLimited(res, detail)) {
    return 'GitHub is limiting requests for your account. Try again in a few minutes.';
  }
  if (res.status === 403 && detail === 'Resource not accessible by integration') {
    const git = path?.match(/^\/repos\/([^/]+\/[^/]+)\/git\/([^/?]+)/);
    if (git) {
      const permission = method === 'GET' ? 'Read' : 'Read and write';
      return `GitHub denied ${method} git/${git[2]} on ${git[1]}. Check that the Front Matter GitHub App is installed on this repository with Contents: ${permission}, and that your account has the same access.`;
    }
  }
  if (res.status === 404) {
    return 'GitHub could not find this. It may not exist, or the Front Matter app has no access to it.';
  }
  if (res.status >= 500) {
    return 'GitHub is having problems. Try again in a moment.';
  }
  return `GitHub refused this: ${detail || res.status}`;
}

export const gh = async <T>(token: string, path: string, init?: RequestInit) => (await raw(token, path, init)).json() as Promise<T>;
export const post = <T>(token: string, path: string, body: unknown, method = 'POST') => gh<T>(token, path, { method, body: JSON.stringify(body) });
export const base = (owner: string, repo: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
export const refPath = (branch: string) => branch.split('/').map(encodeURIComponent).join('/');

export async function getUser(token: string) {
  const u = await gh<{ id: number; login: string; name: string | null }>(token, '/user');
  return { id: String(u.id), login: u.login, name: u.name };
}

/** Repositories the app is installed on and this user can reach. */
export async function listRepos(token: string): Promise<{ repos: RepoSummary[]; installed: boolean }> {
  type ApiRepo = { name: string; owner: { login: string }; private: boolean; archived: boolean; pushed_at: string | null; permissions?: { push?: boolean } };
  const { installations } = await gh<{ installations: Array<{ id: number }> }>(token, '/user/installations?per_page=100');
  const lists = await Promise.all(
    installations.map(async ({ id }) => {
      const found: ApiRepo[] = [];
      for (let page = 1; page <= 5; page++) {
        const { repositories } = await gh<{ repositories: ApiRepo[] }>(token, `/user/installations/${id}/repositories?per_page=100&page=${page}`);
        found.push(...repositories);
        if (repositories.length < 100) {
          break;
        }
      }
      return found;
    }),
  );
  const repos = lists
    .flat()
    .filter((r) => !r.archived)
    .map((r) => ({ owner: r.owner.login, name: r.name, private: r.private, canPush: !!r.permissions?.push, pushedAt: r.pushed_at }))
    .sort((a, b) => (b.pushedAt ?? '').localeCompare(a.pushedAt ?? ''));
  return { repos, installed: installations.length > 0 };
}

interface Tree {
  head: string;
  files: Array<{ path: string; sha: string; size?: number }>;
  submodules: Array<{ path: string; sha: string }>;
}

export async function branchHead(token: string, owner: string, repo: string, branch: string): Promise<string> {
  return (await gh<{ object: { sha: string } }>(token, `${base(owner, repo)}/git/ref/heads/${refPath(branch)}`)).object.sha;
}

export async function readTree(token: string, owner: string, repo: string, branch: string): Promise<Tree> {
  const head = await branchHead(token, owner, repo, branch);
  const { tree, truncated } = await gh<{ truncated: boolean; tree: Array<{ path: string; type: string; mode: string; sha: string; size?: number }> }>(
    token,
    `${base(owner, repo)}/git/trees/${head}?recursive=1`,
  );
  if (truncated) {
    throw new GitHubError(`${owner}/${repo} has too many files to open here.`, 422);
  }
  return {
    head,
    // Symlinks are blobs too; saving over one would replace the link.
    files: tree.filter((e) => e.type === 'blob' && e.mode !== '120000'),
    // A submodule is only a pointer; its files live in another repository.
    submodules: tree.filter((e) => e.type === 'commit'),
  };
}

/** The GitHub repositories behind a site's submodules, from the text of `.gitmodules`. */
export function parseModules(text: string, owner: string): Array<Omit<Mount, 'branch'> & { branch?: string }> {
  return text.split(/^\s*\[submodule/m).slice(1).flatMap((part) => {
    const get = (name: string) => new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, 'm').exec(part)?.[1];
    const [path, url, branch] = [get('path'), get('url') ?? '', get('branch')];
    const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url) ?? /^\.\.\/()([\w.-]+?)(?:\.git)?\/?$/.exec(url);
    return path && m ? [{ path: path.replace(/\/+$/, ''), owner: m[1] || owner, repo: m[2], ...(branch && branch !== '.' ? { branch } : {}) }] : [];
  });
}

async function mountOf(token: string, module: Omit<Mount, 'branch'> & { branch?: string }): Promise<Mount> {
  try {
    return { ...module, branch: module.branch ?? (await gh<{ default_branch: string }>(token, base(module.owner, module.repo))).default_branch };
  } catch (e) {
    throw e instanceof GitHubError && e.status === 404 ? noAccess(module) : e;
  }
}
const noAccess = (m: { path: string; owner: string; repo: string }) =>
  new GitHubError(`This site keeps "${m.path}" in another repository, ${m.owner}/${m.repo}. Give the Front Matter app access to that one too.`, 422);

/** A site's files and settings, without reading its pages. */
export async function openSite(token: string, owner: string, repo: string, branchArg?: string) {
  const info = await gh<{ default_branch: string; private: boolean; permissions?: { push?: boolean } }>(token, base(owner, repo));
  const branch = branchArg || info.default_branch;
  const own = await readTree(token, owner, repo, branch);

  // Files of the site by path, with the repository each one is in.
  const files = new Map(own.files.map((f) => [f.path, { ...f, owner, repo }]));
  const texts: Record<string, string> = {};
  const read = async (paths: string[]) => {
    const groups = new Map<string, string[]>();
    for (const p of new Set(paths.filter((x) => files.has(x) && texts[x] === undefined))) {
      const f = files.get(p)!;
      const name = `${f.owner}/${f.repo}`;
      groups.set(name, [...(groups.get(name) ?? []), p]);
    }
    const shas = new Map([...files].map(([p, f]) => [p, f.sha]));
    for (const [name, group] of groups) {
      const [o, r] = name.split('/');
      Object.assign(texts, await readTexts(token, o, r, group, shas));
    }
  };

  const configPath = findConfigFile([...files.keys()]);
  if (!configPath) {
    throw new NoConfigError('There is no frontmatter.json in this repository yet.');
  }
  await read([configPath, '.gitmodules']);
  const modules = own.submodules.length > 0 ? parseModules(texts['.gitmodules'] ?? '', owner) : [];
  const mounts: Mount[] = [];
  /** Add the files of the submodules that hold one of these paths. Themes and the like stay out. */
  const mount = async (paths: string[]) => {
    for (const m of modules) {
      const wanted = paths.some((p) => p && (p === m.path || isInside(m.path, p) || isInside(p, m.path)));
      if (wanted && !mounts.some((x) => x.path === m.path)) {
        const full = await mountOf(token, m);
        const tree = await readTree(token, full.owner, full.repo, full.branch).catch((e) => {
          throw e instanceof GitHubError && e.status === 404 ? noAccess(full) : e;
        });
        mounts.push(full);
        tree.files.forEach((f) => files.set(`${m.path}/${f.path}`, { ...f, path: `${m.path}/${f.path}`, owner: full.owner, repo: full.repo }));
      }
    }
  };

  const extended = localExtends(configPath, texts[configPath]);
  const dot = dirname(configPath) ? `${dirname(configPath)}/.frontmatter` : '.frontmatter';
  await mount([...extended, ...modules.filter((m) => m.path === dot).map((m) => m.path)]);
  await read([...configFiles([...files.keys()], configPath), ...extended]);
  const config = buildConfig(configPath, texts);
  const fixed = (p: string) => p.split('*')[0].replace(/\/[^/]*$/, (x) => (p.includes('*') ? '' : x));
  await mount([...config.folders.map((f) => fixed(f.path)), config.staticFolder, ...config.dataFiles.map((d) => d.file), ...config.dataFolders.map((d) => d.path)]);

  config.dataFiles = allDataFiles(config, [...files.keys()]);
  return { info, branch, mounts, files, texts, read, config };
}

/** `known` are versions of pages the browser still has. Those are not read again. */
export async function loadSite(token: string, owner: string, repo: string, branchArg?: string, known = new Set<string>()): Promise<Omit<SiteAnswer, 'runner'>> {
  const { info, branch, mounts, files, texts, read, config } = await openSite(token, owner, repo, branchArg);
  const all = [...files.values()];
  let pages = all.filter((f) => isWritablePath(f.path) && folderFor(f.path, config) && (f.size ?? 0) <= MAX_PAGE_BYTES);
  if (pages.length > MAX_PAGES) {
    config.notices.push(`This site has ${pages.length} files. Only the first ${MAX_PAGES} are listed.`);
    pages = pages.slice(0, MAX_PAGES);
  }
  const database = `${config.root ? `${config.root}/` : ''}.frontmatter/database/mediaDb.json`;
  const [drafts] = await Promise.all([siteDrafts(token, { owner, repo, branch }, mounts, files, config), read([...pages.filter((p) => !known.has(p.sha)).map((p) => p.path), database])]);
  const meta = mediaMeta(texts[database], config.root);
  const data = new Set(config.dataFiles.map((d) => d.file));

  return {
    owner,
    repo,
    branch,
    mounts,
    private: info.private,
    canPush: !!info.permissions?.push,
    config,
    pages: pages.map(({ path, sha }) => (known.has(sha) ? { path, sha } : { path, sha, head: frontMatterHead(texts[path]) })),
    media: all
      .filter((f) => isMedia(f.path) && (isInside(config.staticFolder, f.path) || config.folders.some((d) => !d.path.includes('*') && isInside(d.path, f.path))))
      .map(({ path, sha }) => ({ path, sha, meta: meta(path) })),
    data: all.filter((f) => data.has(f.path)).map(({ path, sha }) => ({ path, sha })),
    drafts,
  };
}

/** Drafts of this site's pages, also those in a submodule. */
async function siteDrafts(token: string, own: Omit<Mount, 'path'>, mounts: Mount[], files: Map<string, { sha: string }>, config: SiteConfig): Promise<DraftFile[]> {
  const places = [{ ...own, path: '' }, ...mounts];
  const lists = await Promise.all(
    places.map(async (m) => {
      const outer = (p: string) => (m.path ? `${m.path}/${p}` : p);
      const published = new Map([...files].filter(([p]) => isInside(m.path, p)).map(([p, f]) => [m.path ? p.slice(m.path.length + 1) : p, f.sha]));
      try {
        const { drafts, more } = await listDrafts(token, m.owner, m.repo, m.branch, published);
        if (more) {
          config.notices.push(`${m.owner}/${m.repo} has more than 100 drafts. The rest is not listed.`);
        }
        return drafts.map((d) => ({ path: outer(d.path), commit: d.commit, head: frontMatterHead(d.text) }));
      } catch (e) {
        if (e instanceof GitHubError && e.status === 401) {
          throw e;
        }
        // The site itself is fine without them.
        config.notices.push(`The drafts in ${m.owner}/${m.repo} could not be read: ${(e as Error).message}`);
        return [];
      }
    }),
  );
  return lists.flat().filter((d) => folderFor(d.path, config));
}

export async function readTexts(token: string, owner: string, repo: string, paths: string[], shas: Map<string, string>): Promise<Record<string, string>> {
  const wanted = [...new Set(paths.map((p) => shas.get(p)!))];
  const text = new Map<string, string>();
  const chunks = Array.from({ length: Math.ceil(wanted.length / BATCH) }, (_, i) => wanted.slice(i * BATCH, (i + 1) * BATCH));
  const worker = async () => {
    for (let chunk = chunks.shift(); chunk; chunk = chunks.shift()) {
      const fields = chunk.map((_, i) => `b${i}: object(oid: $s${i}) { ... on Blob { text isTruncated } }`);
      const blobs = await graphql<{ text: string | null; isTruncated: boolean }>(token, owner, repo, chunk, 'GitObjectID!', fields);
      for (const [i, sha] of chunk.entries()) {
        const blob = blobs[`b${i}`];
        text.set(sha, blob && blob.text !== null && !blob.isTruncated ? blob.text : await readText(token, owner, repo, sha));
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return Object.fromEntries(paths.map((p) => [p, text.get(shas.get(p)!)!]));
}

export async function graphql<T>(token: string, owner: string, repo: string, values: string[], type: string, fields: string[]): Promise<Record<string, T | null>> {
  const vars = values.map((_, i) => `$s${i}: ${type}`).join(', ');
  const res = await post<{ data?: { repository: Record<string, T | null> | null }; errors?: Array<{ message: string }> }>(token, '/graphql', {
    query: `query($owner: String!, $name: String!, ${vars}) { repository(owner: $owner, name: $name) { ${fields.join('\n')} } }`,
    variables: { owner, name: repo, ...Object.fromEntries(values.map((v, i) => [`s${i}`, v])) },
  });
  // GraphQL reports failures in a 200 response.
  if (!res.data?.repository || res.errors?.length) {
    throw new GitHubError(`GitHub could not read these files: ${res.errors?.[0]?.message ?? 'no data'}`, 502);
  }
  return res.data.repository;
}

/** The contents of one file. The body is not read yet, so that a video can be passed on. */
export const readBlob = (token: string, owner: string, repo: string, sha: string): Promise<Response> =>
  raw(token, `${base(owner, repo)}/git/blobs/${sha}`, { headers: { Accept: 'application/vnd.github.raw+json' } });

/** `ignoreBOM` keeps a byte order mark in the text, so saving doesn't drop it. */
export const readText = async (token: string, owner: string, repo: string, sha: string) =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await readBlob(token, owner, repo, sha)).arrayBuffer());

/** The current version of one file, for opening it. */
export async function readPage(token: string, owner: string, repo: string, branch: string, path: string): Promise<{ sha: string; text: string } | null> {
  const [sha] = await currentShas(token, owner, repo, `refs/heads/${branch}`, [path]);
  return sha ? { sha, text: await readText(token, owner, repo, sha) } : null;
}

export async function currentShas(token: string, owner: string, repo: string, rev: string, paths: string[]): Promise<Array<string | null>> {
  const objects = await graphql<{ oid: string }>(
    token, owner, repo, paths.map((p) => `${rev}:${p}`), 'String!',
    paths.map((_, i) => `b${i}: object(expression: $s${i}) { oid }`),
  );
  return paths.map((_, i) => objects[`b${i}`]?.oid ?? null);
}

/** Save files of a site. Files in a submodule go to its own repository, and the site's
 *  repository then points at that new commit, as Git does on a computer. */
export async function saveSite(token: string, owner: string, repo: string, branch: string, changes: FileChange[], message: string) {
  const [modulesSha] = await currentShas(token, owner, repo, `refs/heads/${branch}`, ['.gitmodules']);
  const modules = modulesSha ? parseModules(await readText(token, owner, repo, modulesSha), owner) : [];
  const moduleOf = (path: string) => modules.find((m) => isInside(m.path, path));
  const own = changes.filter((c) => !moduleOf(c.path));
  const used = modules.filter((m) => changes.some((c) => moduleOf(c.path) === m));

  const inside = (m: (typeof modules)[number]) => changes.filter((c) => moduleOf(c.path) === m).map((c) => ({ ...c, path: c.path.slice(m.path.length + 1) }));
  const targets = await Promise.all(used.map((m) => mountOf(token, m)));
  if (used.length + (own.length > 0 ? 1 : 0) > 1) {
    // Find a conflict before anything is written, so that a save is not left half done.
    const checks = [
      checkUnchanged(token, owner, repo, `refs/heads/${branch}`, own).then(() => [], conflictsIn('')),
      ...used.map((m, i) => checkUnchanged(token, targets[i].owner, targets[i].repo, `refs/heads/${targets[i].branch}`, inside(m)).then(() => [], conflictsIn(`${m.path}/`))),
    ];
    const moved = (await Promise.all(checks)).flat();
    if (moved.length > 0) {
      throw new ConflictError(moved);
    }
  }
  const shas: Record<string, string> = {};
  const pointers: Array<{ path: string; sha: string }> = [];
  for (const [i, m] of used.entries()) {
    const [target, inner] = [targets[i], inside(m)];
    const done = await commit(token, target.owner, target.repo, target.branch, inner, message).catch((e) => {
      throw e instanceof ConflictError ? new ConflictError(e.paths.map((p) => `${m.path}/${p}`)) : e;
    });
    Object.entries(done.shas).forEach(([p, sha]) => (shas[`${m.path}/${p}`] = sha));
    pointers.push({ path: m.path, sha: done.commitSha });
  }
  try {
    const done = await commit(token, owner, repo, branch, own, message, pointers);
    return { commitSha: done.commitSha, shas: { ...shas, ...done.shas } };
  } catch (e) {
    if (pointers.length === 0 || own.length > 0) {
      throw e;
    }
    // The content itself is safe in its own repository.
    return { commitSha: pointers[0].sha, shas, warning: `Saved, but ${owner}/${repo} could not be updated to the new version: ${(e as Error).message}` };
  }
}

const conflictsIn = (folder: string) => (e: unknown): string[] => {
  if (e instanceof ConflictError) {
    return e.paths.map((p) => folder + p);
  }
  throw e;
};

export async function checkUnchanged(token: string, owner: string, repo: string, rev: string, changes: FileChange[]) {
  const current = changes.length > 0 ? await currentShas(token, owner, repo, rev, changes.map((c) => c.path)) : [];
  const moved = changes.filter((c, i) => current[i] !== c.baseSha);
  if (moved.length > 0) {
    throw new ConflictError(moved.map((c) => c.path));
  }
}

/** A download link for a repository at a commit. It works for a few minutes and only for
 *  this one download, so the runner never needs the token. */
export async function archiveLink(token: string, owner: string, repo: string, sha: string): Promise<string> {
  const res = await fetch(`${api()}${base(owner, repo)}/tarball/${sha}`, { redirect: 'manual', headers: headers(token) });
  const link = res.headers.get('location');
  if (!link) {
    throw new GitHubError(friendly(res, ''), res.status === 200 ? 502 : res.status);
  }
  return link;
}

/** Upload files, and return what a new tree says about them. */
export const treeEntries = (token: string, root: string, changes: FileChange[]) =>
  Promise.all(
    changes.map(async (c) => ({
      path: c.path,
      mode: '100644',
      type: 'blob',
      sha: c.remove
        ? null
        : (await post<{ sha: string }>(token, `${root}/git/blobs`, c.base64 !== undefined ? { content: c.base64, encoding: 'base64' } : { content: c.content ?? '', encoding: 'utf-8' })).sha,
    })),
  );

/** Commit files to a branch. Someone else's commits to other files don't get in the way;
 *  a change to one of these files does, and is reported instead of overwritten. */
export async function commit(token: string, owner: string, repo: string, branch: string, changes: FileChange[], message: string, pointers: Array<{ path: string; sha: string }> = []) {
  const root = base(owner, repo);
  const blobs = await treeEntries(token, root, changes);
  const tree = [
    ...blobs,
    ...pointers.map((p) => ({ path: p.path, mode: '160000', type: 'commit', sha: p.sha })),
  ];

  for (let attempt = 1; ; attempt++) {
    const head = await gh<{ object: { sha: string } }>(token, `${root}/git/ref/heads/${refPath(branch)}`);
    await checkUnchanged(token, owner, repo, head.object.sha, changes);
    const parent = await gh<{ tree: { sha: string } }>(token, `${root}/git/commits/${head.object.sha}`);
    const newTree = await post<{ sha: string }>(token, `${root}/git/trees`, { base_tree: parent.tree.sha, tree });
    const created = await post<{ sha: string }>(token, `${root}/git/commits`, { message, tree: newTree.sha, parents: [head.object.sha] });
    try {
      await post(token, `${root}/git/refs/heads/${refPath(branch)}`, { sha: created.sha, force: false }, 'PATCH');
    } catch (e) {
      // Someone pushed in between: check again against the new head.
      if (e instanceof GitHubError && e.status === 422 && /fast.?forward/i.test(e.detail) && attempt < 4) {
        continue;
      }
      throw e;
    }
    return { commitSha: created.sha, shas: Object.fromEntries(changes.flatMap((c, i) => (blobs[i].sha ? [[c.path, blobs[i].sha!]] : []))) };
  }
}
