// The app's backend: a web server on this computer only, that answers from folders on disk. The window is its one client.
//
// Plain Node, no Electron: `host` is how it asks the app around it for a folder dialog and
// the like. That is also what lets the browser tests drive it without a window.

import { timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { release, type, userInfo } from 'node:os';
import { extname as ext, join, normalize, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { servePreview, Workspace } from '../../runner/server.mjs';
import { ConfigError, NoConfigError } from '../core/config';
import { isMedia, isPdf, isReadablePath, isSafePath, isWritablePath, mediaMime } from '../core/paths';
import { type Preferences, readPreferences } from '../core/preferences';
import { changeWords, readWords, type Words } from '../core/proof';
import type { FileChange, Settled, SiteConfig } from '../core/types';
import { channelOf, COMMANDS, type UpdateCommand, type UpdateState } from '../core/updates';
import { locate } from './files';
import { AiError, aiStatus, createAi } from './aiApi';
import type { AiToolSpec } from './ai/tools';
import { changeOf, GitError, gitState, history, pull, sync, undoChange, versionAt } from './git';
import { listBranches, switchBranch } from './branches';
import { checkReview, leaveReview, reviewState, sendForReview, type Tools, pointToContent } from './review';
import { ReviewSites } from './reviewSite';
import { answerReview, commentReview, listReviews, mergeReview, reviewAsset, reviewDetail, reviewFile } from './reviews';
import { applyCombine, lookCombine } from './combine';
import { checkLinks } from './links';
import { BadRequest, ConflictError, type Project } from './project';
import { Registry } from './registry';
import { choosePath } from './choose';
import { GitHubSignIn, installGit, needs, setName } from './needs';
import { launch as start, type Launch, openFile, openTerminal, show, terminals } from './open';
import { cloneSite, createSite, usualPlace } from './start';

export interface Host {
  /** Let the person choose a folder; null when they change their mind. */
  pickFolder?: (title?: string, from?: string) => Promise<string | null>;
  /** The same for a file. `from`: the file or folder to begin at. */
  pickFile?: (title: string, from: string, extensions: string[]) => Promise<string | null>;
  /** Read again where the programs of this computer are. */
  refresh?: () => Promise<void>;
  /** How the app looks, when it starts and after every change. */
  prefer?: (preferences: Preferences) => void;
  /** Updating the app. Without it, for example in a browser, there is nothing to show. */
  updates?: { state: () => UpdateState; run: (command: UpdateCommand) => void };
}

export interface LocalOptions {
  /** Where the app keeps its own files, such as the list of opened folders. */
  dataDir: string;
  /** The built interface: `index.html` and what it loads. */
  ui: string;
  /** Only requests that carry this may use the server. */
  key: string;
  port?: number;
  /** Of the app, to show. */
  version?: string;
  /** The computer's own, for feedback. */
  system?: string;
  host?: Host;
  /** AI tools besides the known ones. */
  aiTools?: AiToolSpec[];
  /** For tests: where to look for Git, Node and GitHub's tool, and what starts other programs. */
  env?: NodeJS.ProcessEnv;
  launch?: Launch;
}

const MAX_BODY = 60_000_000;
const COOKIE = 'fm_local';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.map': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

class NotFound extends Error {}

/** The icon a site shows in a browser tab, where sites usually have it. */
function siteIcon(root: string): string | undefined {
  const names = ['favicon.svg', 'apple-touch-icon.png', 'favicon.png', 'favicon-32x32.png', 'favicon.ico'];
  return ['public', 'static', 'src', 'assets', '', 'public/images', 'static/images'].flatMap((dir) => names.map((name) => (dir ? `${dir}/${name}` : name))).find((path) => existsSync(join(root, path)));
}

/** Send a file, or the part of it that was asked for: a video can't be searched without. */
async function sendFile(req: IncomingMessage, res: ServerResponse, file: string, headers: Record<string, string>) {
  const { size } = await stat(file);
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') ?? [];
  const part = first ? { start: Number(first), end: last ? Math.min(Number(last), size - 1) : size - 1 } : last ? { start: Math.max(0, size - Number(last)), end: size - 1 } : null;
  if (part && (part.start >= size || part.start > part.end)) {
    res.writeHead(416, { 'content-range': `bytes */${size}` });
    res.end();
    return;
  }
  const stream = createReadStream(file, part ?? {});
  // A file that can't be read is known before the answer starts.
  await new Promise<void>((ok, no) => stream.once('open', () => ok()).once('error', no));
  res.writeHead(part ? 206 : 200, {
    ...headers,
    'accept-ranges': 'bytes',
    'content-length': String(part ? part.end - part.start + 1 : size),
    ...(part && { 'content-range': `bytes ${part.start}-${part.end}/${size}` }),
  });
  // A window that no longer wants it, or a file that goes away halfway, only ends this answer.
  await pipeline(stream, res).catch(() => res.destroy());
}

export async function startLocal({ dataDir, ui, key, port = 0, host = {}, version = '', system = `${type()} ${release()}`, aiTools, env, launch = start }: LocalOptions) {
  const registry = new Registry(dataDir);
  const ai = createAi({ dataDir, tools: aiTools });
  const workspaces = new Map<string, Workspace>();
  const reviewSites = new ReviewSites();
  /** What a review has to know of the site: its rules for Git, and where its content is. */
  const toolsFor = (config: SiteConfig): Tools => ({ env, rules: config.git, folders: [...config.folders.map((f) => f.path), ...config.dataFiles.map((d) => d.file), ...config.dataFolders.map((d) => d.path), ...(config.staticFolder ? [config.staticFolder] : [])] });
  const user = userInfo().username || 'local';
  const signIn = new GitHubSignIn(env, !env);
  /** Kept by the app and not by the window, which forgets it when its address changes. */
  const seenFile = join(dataDir, 'checked.json');
  const preferencesFile = join(dataDir, 'preferences.json');
  const saved: Partial<Preferences> | null = await readFile(preferencesFile, 'utf8').then(JSON.parse).catch(() => null);
  let preferences = readPreferences(saved);
  const keepPreferences = async (next: Preferences) => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(`${preferencesFile}.tmp`, JSON.stringify(next));
    await rename(`${preferencesFile}.tmp`, preferencesFile);
    preferences = next;
  };
  const wordsFile = join(dataDir, 'words.json');
  /** One at a time, so that two changes right after each other are both kept. */
  let words: Promise<Words> = readFile(wordsFile, 'utf8').then(JSON.parse).catch(() => null).then(readWords);
  const keepWords = (change: (now: Words) => Words): Promise<Words> => {
    const before = words;
    const next = before.then(async (now) => {
      const changed = change(now);
      await mkdir(dataDir, { recursive: true });
      await writeFile(`${wordsFile}.tmp`, JSON.stringify(changed));
      await rename(`${wordsFile}.tmp`, wordsFile);
      return changed;
    });
    words = next.catch(() => before);
    return next;
  };
  // Who installs a test version wants the next one too. Kept, so that it stays that way after a release.
  if (channelOf(version) === 'beta' && !saved?.channel) {
    const next: Preferences = { ...preferences, channel: 'beta' };
    await keepPreferences(next).catch(() => (preferences = next));
  }
  host.prefer?.(preferences);

  const project = async (id: unknown): Promise<Project> => {
    const found = typeof id === 'string' && /^[\w.-]{1,100}$/.test(id) ? await registry.get(id) : null;
    if (!found) {
      throw new NotFound('This folder is no longer on this computer, or it was moved.');
    }
    return found;
  };

  const workspace = async (p: Project): Promise<Workspace> => {
    const known = workspaces.get(p.id);
    if (known) {
      return known;
    }
    const ws = await servePreview(new Workspace(p.root));
    workspaces.set(p.id, ws);
    return ws;
  };

  const allowed = (req: IncomingMessage) => {
    const given = Buffer.from(/(?:^|;\s*)fm_local=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '');
    const wanted = Buffer.from(key);
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  };

  const server = createServer(async (req, res) => {
    const address = server.address();
    const own = typeof address === 'object' && address ? [`127.0.0.1:${address.port}`, `localhost:${address.port}`] : [];
    const url = new URL(req.url ?? '/', 'http://local');
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
      res.end(JSON.stringify(value));
    };
    // A page on the internet can make a browser call this computer under another name.
    if (!own.includes(req.headers.host ?? '')) {
      return send(403, { error: 'Not allowed.' });
    }
    // The app opens this once: it trades the key for a cookie, so the key is not in every address.
    const opening = /^\/open\/([\w-]+)$/.exec(url.pathname);
    if (opening) {
      const [a, b] = [Buffer.from(opening[1]), Buffer.from(key)];
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return send(403, { error: 'Not allowed.' });
      }
      // Only when the app opens: whoever goes back to the first screen gets that.
      const first = url.search ? null : await registry.startsWith().catch(() => null);
      res.writeHead(302, { location: first ? `/app?repo=local/${first}` : `/app${url.search}`, 'set-cookie': `${COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/` });
      return res.end();
    }
    if (!allowed(req)) {
      return send(403, { error: 'Open Front Matter from the app.' });
    }
    try {
      if (url.pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(req.method ?? '') && req.headers['sec-fetch-site'] !== 'same-origin' && req.headers.origin !== `http://${req.headers.host}`) {
          return send(403, { error: 'Cross-site request refused.' });
        }
        const result = await api(req, res, url);
        return result === undefined ? undefined : send(200, result);
      }
      return await page(req, res, url);
    } catch (e) {
      if (res.headersSent) {
        return res.end();
      }
      if (e instanceof ConflictError) {
        return send(409, { error: e.message, conflicts: e.paths });
      }
      if (e instanceof AiError) {
        return send(aiStatus(e), { error: e.message, code: e.code });
      }
      if (e instanceof GitError) {
        return send(422, { error: e.message, conflicts: e.paths, clash: e.clash || undefined });
      }
      if (e instanceof NoConfigError) {
        return send(422, { error: e.message, setup: true });
      }
      if (e instanceof ConfigError) {
        return send(422, { error: e.message });
      }
      if (e instanceof BadRequest) {
        return send(400, { error: e.message });
      }
      if (e instanceof NotFound) {
        return send(404, { error: e.message });
      }
      console.error(e);
      return send(500, { error: `Something went wrong: ${(e as Error).message}` });
    }
  });

  /** The interface itself. */
  async function page(req: IncomingMessage, res: ServerResponse, url: URL) {
    if (url.pathname === '/') {
      res.writeHead(302, { location: '/app' });
      return res.end();
    }
    if (url.pathname === '/app') {
      const nonce = crypto.randomUUID().replace(/-/g, '');
      // A trusted site with scripts of its own for this app: those load what they need from
      // the internet, as they do in VS Code. Every other site gets the narrow policy.
      const id = /^local\/([\w.-]{1,100})$/.exec(url.searchParams.get('repo') ?? '')?.[1];
      const wide = id ? !!(await (await registry.get(id))?.loadsExtensions().catch(() => false)) : false;
      const html = (await readFile(join(ui, 'index.html'), 'utf8')).replaceAll('__FM_NONCE__', nonce).replaceAll('__FM_USER__', user.replace(/[^\w.-]/g, '')).replaceAll('__FM_EXTENDED__', wide ? id! : '').replaceAll('__FM_THEME__', preferences.theme).replaceAll('__FM_SIZE__', preferences.size).replaceAll('__FM_AUTOSAVE__', preferences.autosave).replaceAll('__FM_PROOF__', preferences.proof).replaceAll('__FM_STYLE__', preferences.style).replaceAll('__FM_ENGLISH__', preferences.english).replaceAll('__FM_UPDATES__', preferences.updates).replaceAll('__FM_CHANNEL__', preferences.channel).replaceAll('__FM_COUNT__', preferences.count).replaceAll('__FM_VERSION__', `Front Matter ${version || 'development'}, ${system}`.replace(/[^\w ,.-]/g, ''));
      const policy = [
        "default-src 'self'",
        wide ? "script-src 'self' https:" : "script-src 'self'",
        wide ? "style-src 'self' 'unsafe-inline' https:" : `style-src 'self' 'nonce-${nonce}'`,
        "style-src-attr 'unsafe-inline'",
        "img-src 'self' https: data: blob:",
        wide ? "connect-src 'self' https:" : "connect-src 'self'",
        wide ? "font-src 'self' https: data:" : "font-src 'self'",
        // The running site, on another port of this computer.
        'frame-src http://localhost:* http://127.0.0.1:*',
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join('; ');
      res.writeHead(200, { 'content-type': TYPES['.html'], 'content-security-policy': policy, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      return res.end(html);
    }
    const file = normalize(join(ui, decodeURIComponent(url.pathname)));
    if (!file.startsWith(ui + sep) || !existsSync(file) || !(await stat(file)).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('Not found');
    }
    await sendFile(req, res, file, { 'content-type': TYPES[ext(file)] ?? 'application/octet-stream', 'cache-control': url.pathname.startsWith('/assets/') ? 'max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' });
  }

  async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      if ((size += (chunk as Buffer).length) > MAX_BODY) {
        throw new BadRequest('This save is too large. Upload fewer or smaller images.');
      }
      chunks.push(chunk as Buffer);
    }
    let value: unknown = null;
    try {
      value = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    } catch {
      // Refused below.
    }
    if (!value || typeof value !== 'object') {
      throw new BadRequest('Invalid request.');
    }
    return value as Record<string, unknown>;
  }

  let syncing: Promise<unknown> = Promise.resolve();
  /** A page or a data file, the only files that open as text. */
  const pagePath = (path: string | null): string => {
    if (!path || (!isWritablePath(path) && !(isSafePath(path) && /\.(json|ya?ml)$/i.test(path)))) {
      throw new BadRequest('This file can not be opened here.');
    }
    return path;
  };
  const text = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');

  /** A folder inside the site, as the window gives it. */
  const inner = (v: unknown) => {
    const root = text(v);
    if (root.startsWith('/') || root.split(/[/\\]/).includes('..')) {
      throw new BadRequest('Unknown folder.');
    }
    return root;
  };
  /** How the site is started here. */
  const runSpec = (given: Record<string, unknown>) => {
    let variables: Record<string, string> = {};
    try {
      variables = given.variables ? (JSON.parse(Buffer.from(text(given.variables, 400_000), 'base64').toString('utf8')) as Record<string, string>) : {};
    } catch {
      throw new BadRequest('The saved variables can no longer be read. Enter them again under Preview → Details → Start settings.');
    }
    return { root: inner(given.root), env: variables, start: text(given.start), prepare: text(given.prepare, 5000) };
  };
  // The other name for this computer, so the site and the app don't share cookies.
  const previewAt = (req: IncomingMessage, at: number | null) => (at ? `http://${(req.headers.host ?? '').startsWith('localhost') ? '127.0.0.1' : 'localhost'}:${at}` : null);

  const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

  /** Returns what to send as JSON, or undefined when it answered itself. */
  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
    const query = url.searchParams;
    const route = `${req.method} ${url.pathname.slice(5)}`;
    switch (route) {
      case 'GET repos': {
        const list = await registry.list();
        return {
          user: { login: user, name: null },
          installed: true,
          installUrl: '',
          local: { version, startWith: await registry.startsWith(), canPick: !!host.pickFolder, parent: usualPlace(list.find((p) => !p.missing)?.folder) },
          repos: list.filter((p) => !p.missing).map((p) => ({ owner: 'local', name: p.id, title: p.name, folder: p.folder, icon: !!siteIcon(p.folder), canPush: true, pushedAt: p.openedAt })),
        };
      }
      case 'POST local/start-with': {
        const { id } = await body(req);
        await registry.startWith(id === null ? null : (await project(id)).id);
        return { ok: true };
      }
      case 'GET local/icon': {
        const { root } = await project(query.get('repo'));
        const path = siteIcon(root);
        const file = path && (await locate(root, path).catch(() => null));
        if (!file) {
          throw new NotFound('This site has no icon.');
        }
        await sendFile(req, res, file, { 'content-type': TYPES[ext(file)] ?? 'application/octet-stream', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff' });
        return undefined;
      }
      case 'POST local/open': {
        const given = await body(req);
        const folder = typeof given.folder === 'string' && given.folder ? given.folder : await host.pickFolder?.();
        if (!folder) {
          return { id: null };
        }
        try {
          return { id: (await registry.add(folder)).id };
        } catch (e) {
          throw new BadRequest((e as Error).message);
        }
      }
      case 'GET local/needs': {
        const quick = query.get('quick') === '1';
        if (!quick) {
          await host.refresh?.().catch(() => {});
        }
        return { seen: existsSync(seenFile), platform: process.platform, items: await needs(env, { quick, usual: !env }) };
      }
      case 'POST local/needs-seen':
        await mkdir(dataDir, { recursive: true });
        await writeFile(seenFile, JSON.stringify({ at: new Date().toISOString() }));
        return { ok: true };
      case 'GET local/updates':
        return { state: host.updates?.state() ?? null };
      case 'POST local/updates': {
        const asked = (await body(req)).command;
        const command = COMMANDS.find((c) => c === asked);
        if (!command) {
          throw new BadRequest('Invalid request.');
        }
        host.updates?.run(command);
        return { state: host.updates?.state() ?? null };
      }
      case 'POST local/preferences': {
        const next = readPreferences(await body(req), preferences);
        await keepPreferences(next);
        host.prefer?.(next);
        return next;
      }
      case 'GET local/words':
        return words;
      case 'POST local/words': {
        const { add, remove, ignore, again } = await body(req);
        return keepWords((now) => changeWords(now, { add: text(add, 100) || undefined, remove: text(remove, 100) || undefined, ignore: text(ignore, 40) || undefined, again: again === true }));
      }
      case 'POST local/git-name': {
        const given = await body(req);
        await setName(text(given.name, 200), text(given.email, 200), env);
        return { ok: true };
      }
      case 'POST local/git-install':
        await installGit();
        return { ok: true };
      case 'POST local/github':
        return signIn.start();
      case 'GET local/github':
        return signIn.status();
      case 'POST local/github-stop':
        signIn.stop();
        return { ok: true };
      case 'POST local/show': {
        const given = await body(req);
        const p = await project(given.repo);
        const path = text(given.path);
        const file = path && isReadablePath(path) ? await locate(p.root, path).catch(() => null) : null;
        if (path && (!file || !existsSync(file))) {
          throw new NotFound('This file is no longer in the folder.');
        }
        if (given.open === true) {
          // Only a kind of file that is read: another one can be a program.
          if (!file || !isPdf(path)) {
            throw new BadRequest('Only a PDF can be opened from here.');
          }
          await openFile(p.root, file, launch);
        } else {
          await show(p.root, file, launch);
        }
        return { ok: true };
      }
      case 'POST local/terminal': {
        const given = await body(req);
        await openTerminal((await project(given.repo)).root, text(given.app, 100), launch);
        return { ok: true };
      }
      case 'POST local/pick':
        return { folder: (await host.pickFolder?.('Choose where to put your site')) ?? null };
      case 'POST local/choose': {
        const given = await body(req);
        const extensions = Array.isArray(given.extensions) ? given.extensions.filter((e): e is string => typeof e === 'string' && /^\w{1,10}$/.test(e)) : [];
        return { path: await choosePath(await project(given.repo), host, given.kind === 'file' ? 'file' : 'folder', text(given.from), extensions) };
      }
      case 'POST local/create': {
        const given = await body(req);
        const folder = await createSite({ kind: given.kind === 'empty' ? 'empty' : 'blog', title: text(given.title, 200), parent: text(given.parent) });
        return { id: (await registry.add(folder)).id };
      }
      case 'POST local/clone': {
        const given = await body(req);
        // The person closed the dialog: stop getting it.
        const stop = new AbortController();
        res.once('close', () => !res.writableEnded && stop.abort());
        return { id: (await registry.add(await cloneSite({ address: text(given.address), parent: text(given.parent) }, stop.signal))).id };
      }
      case 'GET local/script': {
        const found = await (await project(query.get('repo'))).script(query.get('path') ?? '');
        if (!found) {
          throw new NotFound('This script is not in the folder.');
        }
        return found;
      }
      case 'POST local/script': {
        const given = await body(req);
        return (await project(given.repo)).saveScript(text(given.path), typeof given.baseSha === 'string' ? given.baseSha : null, text(given.text, 1_000_000));
      }
      case 'POST local/forget':
        await registry.forget(text((await body(req)).id, 100));
        return { ok: true };
      case 'GET local/ext': {
        const p = await project(query.get('repo'));
        const path = query.get('path') ?? '';
        // Only the files the settings name, and only once the person trusts the folder.
        if (!(await p.loadsExtensions()) || !p.extensions.includes(path)) {
          throw new NotFound('This script is not part of the site.');
        }
        const file = await locate(p.root, path).catch(() => null);
        if (!file || !existsSync(file)) {
          throw new NotFound('This script is no longer in the folder.');
        }
        await sendFile(req, res, file, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        return undefined;
      }
      case 'POST local/trust': {
        const given = await body(req);
        await registry.trust((await project(given.repo)).id, given.trusted !== false);
        return { ok: true };
      }
      case 'POST local/move': {
        const given = await body(req);
        return (await project(given.repo)).move(String(given.from ?? ''), String(given.to ?? ''), given.links === true);
      }
      case 'GET local/links-to':
        return (await project(query.get('repo'))).linksTo(text(query.get('path')));
      case 'GET local/texts':
        return (await project(query.get('repo'))).allTexts();
      case 'POST local/media-meta': {
        const given = await body(req);
        const p = await project(given.repo);
        if (given.meta && typeof given.meta === 'object') {
          const meta = given.meta as Record<string, unknown>;
          await p.setMeta(text(given.path), Object.fromEntries(Object.entries(meta).slice(0, 100).map(([name, value]) => [name, text(value)])));
        } else {
          await p.copyMeta(text(given.from), text(given.to));
        }
        return { ok: true };
      }
      case 'POST local/media-uses': {
        const given = await body(req);
        return (await project(given.repo)).uses(names(given.paths));
      }
      case 'POST local/media-rename': {
        const given = await body(req);
        return (await project(given.repo)).renameMedia(text(given.path), text(given.name, 200), given.folder === undefined ? undefined : text(given.folder));
      }
      case 'POST local/media-convert': {
        const given = await body(req);
        const kind = text(given.kind, 10);
        if (!['webp', 'jpg', 'png'].includes(kind) || typeof given.base64 !== 'string' || !given.base64) {
          throw new BadRequest('Invalid request.');
        }
        return (await project(given.repo)).renameMedia(text(given.path), '', undefined, { kind, sha: text(given.sha, 64), bytes: Buffer.from(given.base64, 'base64') });
      }
      case 'GET local/files':
        return (await project(query.get('repo'))).files();
      case 'GET local/file': {
        const found = await (await project(query.get('repo'))).content(query.get('path') ?? '');
        if (!found) {
          throw new NotFound('This file is no longer in the folder.');
        }
        return found;
      }
      case 'GET local/search':
        return (await project(query.get('repo'))).search(text(query.get('q'), 200));
      case 'POST local/terms': {
        const given = await body(req);
        const to = text(given.to, 200).trim();
        await (await project(given.repo)).saveTerms(text(given.kind, 200), names(given.from), to || null, names(given.add).map((n) => text(n, 200).trim()).filter(Boolean));
        return { ok: true };
      }
      case 'POST local/links':
        return checkLinks(names((await body(req)).urls));
      case 'POST local/pin': {
        const given = await body(req);
        return { pins: await (await project(given.repo)).pin(String(given.path ?? ''), given.pinned !== false) };
      }
      case 'POST site': {
        const given = await body(req);
        const known = Array.isArray(given.known) ? given.known.filter((s): s is string => typeof s === 'string') : [];
        const site = await (await project(given.repo)).load(new Set(known));
        return { ...site, ...(site.local && { local: { ...site.local, canPick: !!host.pickFile, terminals: await terminals(), first: (await registry.startsWith()) === site.repo } }) };
      }
      case 'GET page': {
        const path = pagePath(query.get('path'));
        const found = await (await project(query.get('repo'))).page(path);
        if (!found) {
          throw new NotFound('This file is no longer in the folder.');
        }
        return found;
      }
      case 'GET asset': {
        const path = query.get('path') ?? '';
        if (!isReadablePath(path) || !isMedia(path)) {
          throw new BadRequest('This is not a media file.');
        }
        const p = await project(query.get('repo'));
        const file = await locate(p.root, path).catch(() => null);
        const info = file ? await stat(file).catch(() => null) : null;
        if (!file || !info?.isFile()) {
          throw new NotFound('This file is no longer in the folder.');
        }
        await sendFile(req, res, file, {
          'content-type': mediaMime(path),
          // An SVG can carry script.
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          // The address has the file's version in it, so it never changes.
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        });
        return undefined;
      }
      case 'POST commit': {
        const given = await body(req);
        return (await project(given.repo)).save(given.files as FileChange[]);
      }
      case 'GET settings':
        return { ...(await (await project(query.get('repo'))).settingsInfo()), canPick: !!host.pickFile };
      case 'POST settings': {
        const given = await body(req);
        const { path, baseSha, text: next } = given;
        if (typeof path !== 'string' || typeof next !== 'string' || next.length > 1_000_000 || !(baseSha === null || (typeof baseSha === 'string' && /^[0-9a-f]{40}$/.test(baseSha)))) {
          throw new BadRequest('Invalid request.');
        }
        return (await project(given.repo)).saveSettings(path, baseSha, next);
      }
      case 'GET ai':
        return ai.state(query.get('again') === '1');
      case 'GET ai/offers':
        return ai.offers();
      case 'POST ai/prefs':
        return ai.choose(await body(req));
      case 'POST ai/ask': {
        const given = await body(req);
        return ai.ask(await project(given.repo), given);
      }
      case 'GET ai/ask/so-far':
        return ai.soFar(query.get('as') ?? '');
      case 'POST ai/chat/open': {
        const given = await body(req);
        return ai.open(await project(given.repo), given);
      }
      case 'POST ai/chat/send':
        return ai.send(await body(req));
      case 'GET ai/chat/events':
        return ai.events(query.get('id') ?? '', Number(query.get('after')) || 0);
      case 'POST ai/chat/answer':
        return ai.answer(await body(req));
      case 'POST ai/chat/cancel':
        return ai.cancel(await body(req));
      case 'POST ai/chat/choose':
        return ai.pick(await body(req));
      case 'POST ai/chat/close':
        return ai.close(await body(req));
      case 'GET ai/chats':
        return ai.chats(await project(query.get('repo')));
      case 'GET ai/chats/one':
        return ai.kept(await project(query.get('repo')), query.get('key') ?? '');
      case 'POST ai/chats/keep': {
        const given = await body(req);
        return ai.keep(await project(given.repo), given);
      }
      case 'POST ai/chats/delete': {
        const given = await body(req);
        return ai.drop(await project(given.repo), given);
      }
      case 'GET git':
        {
          const { root } = await project(query.get('repo'));
          // Two of Git getting changes at once get in each other's way.
          return query.get('fetch') === '1' ? (syncing = syncing.catch(() => null).then(() => gitState(root, { fetch: true }))) : gitState(root);
        }
      case 'GET git/branches': {
        const { root } = await project(query.get('repo'));
        return query.get('fetch') === '1' ? (syncing = syncing.catch(() => null).then(() => listBranches(root, { fetch: true }))) : listBranches(root);
      }
      case 'POST git/switch': {
        const given = await body(req);
        const p = await project(given.repo);
        const { config } = await p.load();
        const wanted = { path: text(given.path), name: text(given.name, 300), create: given.create === true, keep: typeof given.keep === 'string' ? text(given.keep, 5000) : null };
        return (syncing = syncing.catch(() => null).then(() => switchBranch(p.root, config.git, wanted)));
      }
      case 'POST git/pull': {
        const p = await project((await body(req)).repo);
        const { config } = await p.load();
        return (syncing = syncing.catch(() => null).then(() => pull(p.root, config.git)));
      }
      case 'POST git/clashes': {
        const p = await project((await body(req)).repo);
        const { config } = await p.load();
        return (syncing = syncing.catch(() => null).then(() => lookCombine(p.root, config.git)));
      }
      case 'POST git/combine': {
        const given = await body(req);
        const p = await project(given.repo);
        const { config } = await p.load();
        const files = (Array.isArray(given.files) ? given.files : []).map((f: Record<string, unknown>): Settled => {
          if (typeof f?.path !== 'string' || (typeof f.text !== 'string' && f.keep !== 'mine' && f.keep !== 'theirs')) {
            throw new BadRequest('Invalid request.');
          }
          return typeof f.text === 'string' ? { path: f.path, text: f.text } : { path: f.path, keep: f.keep as 'mine' | 'theirs' };
        });
        return (syncing = syncing.catch(() => null).then(() => applyCombine(p.root, config.git, text(given.key), files)));
      }
      case 'POST git/sync': {
        const given = await body(req);
        const p = await project(given.repo);
        const { config } = await p.load();
        // One at a time: two runs of Git in one folder get in each other's way.
        return (syncing = syncing.catch(() => null).then(() => checkReview(p.root, config.git, toolsFor(config))).then(() => sync(p.root, config.git, text(given.message, 5000), Array.isArray(given.only) ? names(given.only) : undefined)));
      }
      case 'GET git/review': {
        const p = await project(query.get('repo'));
        const { config } = await p.load();
        return reviewState(p.root, config.git, toolsFor(config));
      }
      case 'POST git/review': {
        const given = await body(req);
        const p = await project(given.repo);
        const { config } = await p.load();
        const wanted = { title: text(given.title, 250), text: text(given.text, 20_000), only: Array.isArray(given.only) ? names(given.only) : undefined };
        return (syncing = syncing.catch(() => null).then(() => sendForReview(p.root, config.git, wanted, toolsFor(config))));
      }
      case 'POST git/review-leave': {
        const p = await project((await body(req)).repo);
        const { config } = await p.load();
        return (syncing = syncing.catch(() => null).then(() => leaveReview(p.root, config.git, toolsFor(config))));
      }
      case 'GET git/reviews': {
        const p = await project(query.get('repo'));
        return listReviews(p.root, toolsFor((await p.load()).config));
      }
      case 'GET git/review-detail': {
        const p = await project(query.get('repo'));
        return reviewDetail(p.root, Number(query.get('number')), toolsFor((await p.load()).config), query.get('part') ?? '');
      }
      case 'GET git/review-file': {
        const path = query.get('path') ?? '';
        const p = await project(query.get('repo'));
        const found = isSafePath(path) ? await reviewFile(p.root, query.get('from') ?? '', query.get('to') ?? '', path, query.get('part') ?? '', toolsFor((await p.load()).config)) : null;
        if (!found) {
          throw new NotFound('This file could not be read. You can see it on GitHub.');
        }
        return found;
      }
      case 'GET git/review-asset': {
        const path = query.get('path') ?? '';
        const p = await project(query.get('repo'));
        const bytes = isSafePath(path) && isMedia(path) ? await reviewAsset(p.root, query.get('commit') ?? '', path, query.get('part') ?? '', toolsFor((await p.load()).config)) : null;
        if (!bytes) {
          throw new NotFound('This file could not be read. You can see it on GitHub.');
        }
        res.writeHead(200, { 'content-type': mediaMime(path), 'content-length': bytes.length, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        res.end(bytes);
        return undefined;
      }
      case 'POST git/review-content': {
        const p = await project((await body(req)).repo);
        const { config } = await p.load();
        return (syncing = syncing.catch(() => null).then(() => pointToContent(p.root, toolsFor(config))));
      }
      case 'GET git/review-site': {
        const status = reviewSites.status((await project(query.get('repo'))).id, Number(query.get('after')) || 0);
        return { site: status && { ...status, previewPort: undefined, preview: previewAt(req, status.previewPort) } };
      }
      case 'POST git/review-site': {
        const given = await body(req);
        const p = await project(given.repo);
        const together = (Array.isArray(given.together) ? given.together : []).slice(0, 20).map((t: Record<string, unknown>) => ({ part: text(t?.part), number: Number(t?.number), head: text(t?.head, 64) }));
        await reviewSites.open(p.id, p.root, { part: text(given.part), number: Number(given.number), head: text(given.head, 64), together }, runSpec(given), toolsFor((await p.load()).config));
        return { ok: true };
      }
      case 'POST git/review-site-stop':
        await reviewSites.stop((await project((await body(req)).repo)).id);
        return { ok: true };
      case 'POST git/review-answer': {
        const given = await body(req);
        const p = await project(given.repo);
        await answerReview(p.root, { number: Number(given.number), part: text(given.part), head: text(given.head, 64), answer: text(given.answer, 20), text: text(given.text, 20_000) }, toolsFor((await p.load()).config));
        return { ok: true };
      }
      case 'POST git/review-comment': {
        const given = await body(req);
        const p = await project(given.repo);
        await commentReview(p.root, {
          number: Number(given.number), part: text(given.part), head: text(given.head, 64), path: text(given.path), line: Number(given.line), side: text(given.side, 10),
          ...(given.answers !== undefined && { answers: Number(given.answers) }), text: text(given.text, 20_000),
        }, toolsFor((await p.load()).config));
        return { ok: true };
      }
      case 'POST git/review-merge': {
        const given = await body(req);
        const p = await project(given.repo);
        const { config } = await p.load();
        return (syncing = syncing.catch(() => null).then(() => mergeReview(p.root, Number(given.number), text(given.head, 64), toolsFor(config), text(given.part))));
      }
      case 'GET git/history':
        return history((await project(query.get('repo'))).root, pagePath(query.get('path')));
      case 'GET git/version': {
        const found = await versionAt((await project(query.get('repo'))).root, pagePath(query.get('path')), query.get('commit') ?? '');
        if (found === null) {
          throw new NotFound('This version can no longer be found.');
        }
        return { text: found };
      }
      case 'GET git/change': {
        const found = await changeOf((await project(query.get('repo'))).root, query.get('path') ?? '');
        if (!found) {
          throw new NotFound('This file has no changes any more.');
        }
        return found;
      }
      case 'POST git/undo': {
        const given = await body(req);
        const p = await project(given.repo);
        return (syncing = syncing.catch(() => null).then(() => undoChange(p.root, text(given.path))));
      }
    }

    const action = /^workspace\/([a-z]+)$/.exec(url.pathname.slice(5))?.[1];
    if (action && req.method === 'GET') {
      const ws = await workspace(await project(query.get('repo')));
      if (action === 'status') {
        const status = ws.status(Number(query.get('after')) || 0);
        return { ...status, previewPort: undefined, preview: previewAt(req, status.previewPort) };
      }
      if (action === 'job') {
        return ws.jobs.get(query.get('id') ?? '') ?? { done: true, error: 'This script run is not known here.' };
      }
    }
    if (action && req.method === 'POST') {
      const given = await body(req);
      const p = await project(given.repo);
      const ws = await workspace(p);
      switch (action) {
        case 'open':
          ws.open(runSpec(given));
          return { skipped: [] };
        case 'variables': {
          const values = Object.entries((given.values as Record<string, unknown>) ?? {});
          if (values.length > 100 || !values.every(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(k) && typeof v === 'string' && v.length <= 20_000)) {
            throw new BadRequest('Use names with letters, numbers and underscores, such as API_KEY.');
          }
          // Kept by the window on this computer; there is no server to hide them from.
          return { sealed: Buffer.from(JSON.stringify(Object.fromEntries(values))).toString('base64') };
        }
        case 'script': {
          if (!ws.spec) {
            const root = (await p.load().catch(() => null))?.config.root ?? '';
            ws.spec = { root, env: {} };
          }
          return ws.script({ command: text(given.command), script: text(given.script), targets: Array.isArray(given.targets) ? given.targets : [], answers: Array.isArray(given.answers) ? given.answers.map((a) => text(a, 20_000)) : [] });
        }
        case 'cancel':
          ws.stopScript(text(given.id, 20), given.now === true);
          return { ok: true };
        case 'undo':
          await ws.queue(() => ws.undo(text(given.id, 20), given.paths));
          return { ok: true };
        case 'restart':
          await ws.queue(() => (ws.spec ? ws.startServer() : undefined));
          return ws.status();
        case 'stop':
          await ws.stopServer();
          return ws.status();
      }
    }
    throw new NotFound('Unknown request.');
  }

  // What the window remembers, such as edits that are not saved and how it is arranged, belongs
  // to its address. So the port is the same every time, unless something else has it now.
  const listen = (at: number) =>
    new Promise<void>((ok, no) => {
      server.once('error', no);
      server.listen(at, '127.0.0.1', () => (server.off('error', no), ok()));
    });
  const portFile = join(dataDir, 'port.json');
  const last = port || Number(await readFile(portFile, 'utf8').then(JSON.parse).catch(() => 0));
  const again = Number.isInteger(last) && last > 1023 && last < 65536 ? last : 0;
  await listen(port || again).catch((e: NodeJS.ErrnoException) => {
    if (port || !again) {
      throw e;
    }
    return listen(0);
  });
  const { port: chosen } = server.address() as { port: number };
  if (!port && !again) {
    await mkdir(dataDir, { recursive: true }).then(() => writeFile(portFile, JSON.stringify(chosen))).catch(() => {});
  }
  const origin = `http://127.0.0.1:${chosen}`;

  const close = async () => {
    signIn.stop();
    await ai.closeAll().catch(() => {});
    await Promise.all([
      reviewSites.close(),
      ...[...workspaces.values()].map(async (ws) => {
        await ws.close();
        ws.preview.closeAllConnections();
        ws.preview.close();
      }),
    ]);
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  };
  return { origin, url: `${origin}/open/${key}`, registry, close };
}
