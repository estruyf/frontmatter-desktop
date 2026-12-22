// A small in-memory GitHub: sign-in, installations, and the Git Data API calls the app
// makes. Used by the browser tests and by `npm run demo`. Not a general mock: unknown
// requests answer 501, so a new API call in the app shows up as a failure.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const oid = (type, bytes) => createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex');

/** One repository, with its history. */
function createRepo({ files, owner, repo, push = true }) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const refs = new Map();
  const state = { owner, repo, beforePatch: null };
  let serial = 0;

  const addBlob = (bytes) => {
    const sha = oid('blob', bytes);
    blobs.set(sha, bytes);
    return sha;
  };
  const addTree = (map) => {
    const sha = oid('tree', Buffer.from(JSON.stringify([...map].sort())));
    trees.set(sha, map);
    return sha;
  };
  const addCommit = (tree, parents, message) => {
    const sha = oid('commit', Buffer.from(JSON.stringify([tree, parents, message, serial++])));
    commits.set(sha, { tree, parents, message });
    return sha;
  };
  const treeOf = (commit) => trees.get(commits.get(commit).tree);

  refs.set('main', addCommit(addTree(new Map(Object.entries(files).map(([p, c]) => [p, addBlob(Buffer.from(c))]))), [], 'Initial commit'));

  /** Someone else pushes a change. */
  state.push = (path, content, message = `Update ${path}`) => {
    const head = refs.get('main');
    const next = new Map(treeOf(head));
    next.set(path, addBlob(Buffer.from(content)));
    refs.set('main', addCommit(addTree(next), [head], message));
  };
  state.addSubmodule = (path, sha = oid('commit', Buffer.from(path))) => {
    const head = refs.get('main');
    refs.set('main', addCommit(addTree(new Map(treeOf(head)).set(path, sha)), [head], `Add ${path}`));
  };
  state.head = () => refs.get('main');
  state.pointer = (path) => treeOf(refs.get('main')).get(path);
  state.read = (path) => {
    const sha = treeOf(refs.get('main')).get(path);
    return sha ? blobs.get(sha) : undefined;
  };
  state.history = () => {
    const out = [];
    for (let c = refs.get('main'); c; c = commits.get(c).parents[0]) {
      const parent = commits.get(c).parents[0];
      const [now, before] = [treeOf(c), parent ? treeOf(parent) : new Map()];
      out.push({ message: commits.get(c).message, files: [...new Set([...now.keys(), ...before.keys()])].filter((p) => before.get(p) !== now.get(p)) });
    }
    return out;
  };
  const root = `/repos/${owner}/${repo}`;
  const info = { name: repo, owner: { login: owner }, private: true, archived: false, default_branch: 'main', pushed_at: '2026-12-01T10:00:00Z', permissions: { push } };

  /** Drafts by branch name, and what GitHub's list of branches says about them. */
  state.drafts = () => [...refs.keys()].filter((r) => r !== 'main');
  state.draft = (path, name = state.drafts()[0]) => blobs.get(treeOf(refs.get(name)).get(path));
  state.draftCommit = (name = state.drafts()[0]) => commits.get(refs.get(name));
  state.pushDraft = (path, content, message, name = state.drafts()[0]) => {
    const head = refs.get(name);
    refs.set(name, addCommit(addTree(new Map(treeOf(head)).set(path, addBlob(Buffer.from(content)))), [head], message ?? commits.get(head).message));
  };
  state.branches = (prefix) =>
    [...refs].filter(([r]) => `refs/heads/${r}`.startsWith(prefix)).map(([, oid]) => {
      const nodes = [];
      for (let c = oid; c && nodes.length < 10; c = commits.get(c).parents[0]) {
        nodes.push({ message: commits.get(c).message });
      }
      return { target: { oid, history: { nodes } } };
    });
  state.info = info;
  state.blobs = blobs;
  state.at = (rev, path) => treeOf(refs.get(rev) ?? rev).get(path);
  state.routes = [
    ['GET', new RegExp(`^${root}$`), () => info],
    ['GET', new RegExp(`^${root}/git/ref/heads/(.+)$`), ([b]) => refs.has(b) && { object: { sha: refs.get(b) } }],
    ['GET', new RegExp(`^${root}/git/commits/(\\w+)$`), ([sha]) => commits.has(sha) && { tree: { sha: commits.get(sha).tree }, message: commits.get(sha).message }],
    ['GET', new RegExp(`^${root}/git/trees/(\\w+)$`), ([rev]) => {
      // As on GitHub, a commit stands for its tree.
      const sha = commits.get(rev)?.tree ?? rev;
      return trees.has(sha) && { truncated: false, tree: [...trees.get(sha)].map(([path, s]) => (blobs.has(s) ? { path, type: 'blob', mode: '100644', sha: s, size: blobs.get(s).length } : { path, type: 'commit', mode: '160000', sha: s })) };
    }],
    ['GET', new RegExp(`^${root}/git/blobs/(\\w+)$`), ([sha]) => blobs.get(sha)],
    ['POST', new RegExp(`^${root}/git/blobs$`), (_, b) => ({ sha: addBlob(Buffer.from(b.content, b.encoding)) })],
    ['POST', new RegExp(`^${root}/git/trees$`), (_, b) => {
      const next = new Map(trees.get(b.base_tree));
      b.tree.forEach((e) => (e.sha === null ? next.delete(e.path) : next.set(e.path, e.sha)));
      return { sha: addTree(next) };
    }],
    ['POST', new RegExp(`^${root}/git/commits$`), (_, b) => ({ sha: addCommit(b.tree, b.parents, b.message) })],
    ['POST', new RegExp(`^${root}/git/refs$`), (_, b) => {
      if (state.denyCreateRef) {
        return { status: 403, message: 'Resource not accessible by integration' };
      }
      const name = b.ref.replace('refs/heads/', '');
      if (refs.has(name)) {
        return { status: 422, message: 'Reference already exists' };
      }
      refs.set(name, b.sha);
      return { status: 201, object: { sha: b.sha } };
    }],
    ['DELETE', new RegExp(`^${root}/git/refs/heads/(.+)$`), ([b]) => (b !== 'main' && refs.delete(b) ? { status: 204 } : { status: 422, message: 'Reference does not exist' })],
    ['PATCH', new RegExp(`^${root}/git/refs/heads/(.+)$`), ([branch], b) => {
      state.beforePatch?.();
      state.beforePatch = null;
      if (!commits.get(b.sha).parents.includes(refs.get(branch))) {
        return { status: 422, message: 'Update is not a fast forward' };
      }
      refs.set(branch, b.sha);
      return { object: { sha: b.sha } };
    }],
    ['GET', new RegExp(`^${root}/tarball/(\\w+)$`), ([sha]) => commits.has(sha) && { status: 302, location: `/archive/${owner}/${repo}/${sha}` }],
  ];
  /** The repository as GitHub packs it: everything in one folder named after the commit. */
  state.archive = (sha) => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-github-'));
    for (const [path, s] of treeOf(sha)) {
      const file = join(dir, `${repo}-${sha.slice(0, 7)}`, path);
      mkdirSync(blobs.has(s) ? dirname(file) : file, { recursive: true });
      if (blobs.has(s)) {
        writeFileSync(file, blobs.get(s));
      }
    }
    const { stdout } = spawnSync('tar', ['-czf', '-', '-C', dir, `${repo}-${sha.slice(0, 7)}`], { maxBuffer: 1e9 });
    rmSync(dir, { recursive: true, force: true });
    return stdout;
  };
  return state;
}

/** One account with one site. `id` marks its codes and tokens, so several can share a server.
 *  `others` are more repositories, by name, such as one used as a submodule. */
export function createGitHub({ files, id = 'demo', owner = 'demo', repo = 'my-site', push = true, others = {} }) {
  const log = [];
  const tokens = new Set();
  const refreshTokens = new Set();
  const main = createRepo({ files, owner, repo, push });
  const repos = [main, ...Object.entries(others).map(([name, f]) => createRepo({ files: f, owner, repo: name }))];
  const state = Object.assign(main, { log, login: owner, tokenLife: 28800, texts: [], hold: null, installed: true, others: Object.fromEntries(repos.slice(1).map((r) => [r.repo, r])) });
  let serial = 0;
  state.expireTokens = () => tokens.clear();
  state.revoke = () => (tokens.clear(), refreshTokens.clear());

  const issue = () => {
    const [access_token, refresh_token] = [`ghu_${id}_${++serial}`, `ghr_${id}_${++serial}`];
    tokens.add(access_token);
    refreshTokens.add(refresh_token);
    return { access_token, refresh_token, expires_in: state.tokenLife, refresh_token_expires_in: 15811200 };
  };
  const { info } = main;
  const routes = [
    ['GET', /^\/user$/, () => ({ id: 1000 + (Number(id.replace(/\D/g, '')) || 0), login: state.login, name: 'Demo user', avatar_url: '' })],
    ['GET', /^\/user\/installations$/, () => ({ installations: state.installed ? [{ id: 1 }] : [] })],
    ['GET', /^\/user\/installations\/1\/repositories$/, () => ({ repositories: [info, ...(repos.some((r) => r.repo === 'new-site') ? [{ ...info, name: 'new-site', pushed_at: '2026-01-01T00:00:00Z' }] : [])] })],
    ...repos.flatMap((r) => r.routes),
    // Repositories the app has no access to look like they don't exist.
    ['GET', /^\/repos\/[^/]+\/secret$/, () => null],
    ['POST', /^\/graphql$/, (_, { query, variables }) => {
      const target = repos.find((r) => r.repo === variables.name && r.owner === variables.owner);
      if (!target) {
        return { data: { repository: null }, errors: [{ message: 'Could not resolve to a Repository' }] };
      }
      if (variables.prefix) {
        return { data: { repository: { refs: { pageInfo: { hasNextPage: false }, nodes: target.branches(variables.prefix) } } } };
      }
      const { blobs } = target;
      const repository = {};
      for (const [, alias, kind, name] of query.matchAll(/(b\d+): object\((oid|expression): \$(s\d+)\)/g)) {
        const value = variables[name];
        if (kind === 'oid') {
          state.texts.push(value);
          repository[alias] = blobs.has(value) ? { text: blobs.get(value).toString('utf8').replace(/^\uFEFF/, ''), isTruncated: false } : null;
        } else {
          const at = value.indexOf(':');
          const rev = value.slice(0, at).replace('refs/heads/', '');
          const sha = target.at(rev, value.slice(at + 1));
          repository[alias] = sha ? { oid: sha, text: blobs.get(sha)?.toString('utf8') ?? null, isTruncated: false } : null;
        }
      }
      return { data: { repository } };
    }],
  ];

  state.handle = (req, res, url, body) => {
    const send = (status, value) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (req.method === 'POST' && /^\/(organizations\/[\w-]+\/)?settings\/apps\/new$/.test(url.pathname)) {
      state.manifest = { ...JSON.parse(body.manifest), from: url.pathname };
      const back = new URL(state.manifest.redirect_url);
      back.searchParams.set('code', `code_${id}_app`);
      back.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (req.method === 'POST' && url.pathname === `/app-manifests/code_${id}_app/conversions`) {
      return send(201, { id: 1, slug: 'made-here', name: state.manifest.name, client_id: 'Iv1.made', client_secret: 'made-secret', webhook_secret: null, pem: 'PRIVATE' });
    }
    if (url.pathname === '/login/oauth/authorize') {
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', `code_${id}_`);
      back.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (url.pathname === '/login/oauth/access_token') {
      if (body.grant_type === 'refresh_token' && !refreshTokens.delete(body.refresh_token)) {
        return send(200, { error: 'bad_refresh_token', error_description: 'The refresh token is invalid.' });
      }
      return send(200, state.refuse ? { error: state.refuse, error_description: 'Refused.' } : issue());
    }
    const archive = /^\/archive\/([^/]+)\/([^/]+)\/(\w+)$/.exec(url.pathname);
    if (archive) {
      // Like GitHub's, the link works without the token.
      res.writeHead(200, { 'content-type': 'application/gzip' });
      return res.end(repos.find((r) => r.repo === archive[2]).archive(archive[3]));
    }
    log.push(`${req.method} ${url.pathname}`);
    if (!tokens.has((req.headers.authorization ?? '').replace('Bearer ', ''))) {
      return send(401, { message: 'Bad credentials' });
    }
    for (const [method, pattern, run] of routes) {
      const m = req.method === method && pattern.exec(decodeURIComponent(url.pathname));
      if (m) {
        const result = run(m.slice(1), body);
        if (result?.location) {
          res.writeHead(302, { location: `http://${req.headers.host}${result.location}?account=${id}` });
          return res.end();
        }
        if (Buffer.isBuffer(result)) {
          res.writeHead(200, { 'content-type': 'application/octet-stream' });
          return res.end(result);
        }
        return result ? send(result.status ?? 200, result) : send(404, { message: 'Not Found' });
      }
    }
    console.error('fake GitHub: no answer for', req.method, url.pathname);
    send(501, { message: 'Not implemented in the fake' });
  };
  return Object.assign(state, { id });
}

/** Serve one or more accounts. The browser says which with an `x-account` header when it
 *  signs in; from then on the code and the tokens do. */
export async function serve(accounts) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake');
    const chunks = [];
    for await (const c of req) {
      chunks.push(c);
    }
    const text = Buffer.concat(chunks).toString();
    const form = /urlencoded/.test(req.headers['content-type'] ?? '');
    const body = form ? Object.fromEntries(new URLSearchParams(text)) : text ? JSON.parse(text) : undefined;
    const marked = /^\/app-manifests\/(.*)\//.exec(url.pathname)?.[1] ?? body?.code ?? body?.refresh_token ?? req.headers.authorization ?? '';
    const id = /(?:code|gh[ur])_([^_]+)_/.exec(marked)?.[1] ?? url.searchParams.get('account') ?? req.headers['x-account'];
    const account = accounts.find((a) => a.id === id) ?? accounts[0];
    // A test can make GitHub slow.
    await account.hold;
    account.handle(req, res, url, body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))),
  };
}
