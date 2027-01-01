// One site in a folder on this computer: its settings, pages and files, read
// from and written to disk.

import { allDataFiles, buildConfig, configFiles, dynamicConfigPath, extensibilityScripts, placeholderScripts, runsAfterCreating, findConfigFile, localExtends, NoConfigError, rawConfig, remoteExtends, stripWorkspace } from '../core/config';
import { isChangeList } from '../core/changes';
import { frontMatterHead } from '../core/frontmatter';
import { setAt } from '../core/jsonc';
import { clean, copyMediaMeta, holdsMedia, mediaMeta, setMediaMeta } from '../core/media';
import { afterMove, holdsPages } from '../core/move';
import { basename, dirname, extname, isImage, isInside, isMedia, isReadablePath, isSafePath, isScriptPath, isWritablePath, join } from '../core/paths';
import { addressOfPage, linksTo, pageMove, rebase, repointPages } from '../core/pageLinks';
import { mentions, repoint } from '../core/references';
import { readSettings } from '../core/settings';
import { gatherSettings } from '../core/settingsInfo';
import { isSiteMedia, mediaDatabase, pagesOf, templatesOf } from '../core/site';
import { swapTerms } from '../core/terms';
import type { FileChange, FileContent, MediaMeta, SettingsInfo, SiteAnswer, SiteConfig, SiteFile } from '../core/types';
import { existsSync } from 'node:fs';
import { lstat, mkdir, rename } from 'node:fs/promises';
import { dirname as folderOf, join as at } from 'node:path';
import { fetchExtends, runDynamicConfig } from './dynamic';
import { blobSha, decode, type Entry, git, listFiles, locate, readBytes, removeFile, statSha, writeBytes } from './files';

export class BadRequest extends Error {}
/** Files that changed on disk since they were opened. */
export class ConflictError extends Error {
  constructor(readonly paths: string[]) {
    super('This file changed on disk since you opened it.');
  }
}

/** A larger text is no longer something to read, and would hold up the window. */
const MAX_SHOWN = 2_000_000;

interface Known {
  size: number;
  mtime: number;
  sha: string;
  head?: string;
}

export class Project {
  /** What was read before, by path, so that an unchanged file is not read again. */
  private known = new Map<string, Known>();

  /** The whole text of pages, for searching in them. */
  private texts = new Map<string, { size: number; mtime: number; text: string }>();

  /** Why the site wants to be trusted: the code of its own that the app would run unasked. */
  asksTrust: string[] = [];
  /** The site's scripts for this app: an address, or a file in the folder. */
  extensions: string[] = [];

  constructor(readonly id: string, readonly name: string, readonly root: string, public trusted = false) {}

  async branch(): Promise<string> {
    return (await git(this.root, ['symbolic-ref', '--short', '-q', 'HEAD']))?.trim() || 'local';
  }

  private async text(path: string): Promise<string | undefined> {
    const bytes = await readBytes(this.root, path);
    return bytes ? decode(bytes) : undefined;
  }

  /** The site's files and settings, without reading its pages. */
  async open() {
    const entries = await listFiles(this.root);
    const paths = entries.map((e) => e.path);
    const texts: Record<string, string> = {};
    const has = new Set(paths);
    const read = async (wanted: string[]) => {
      await Promise.all(
        [...new Set(wanted)].filter((p) => has.has(p) && texts[p] === undefined).map(async (p) => {
          const text = await this.text(p);
          if (text !== undefined) {
            texts[p] = text;
          }
        }),
      );
    };
    const configPath = findConfigFile(paths);
    return { entries, paths, texts, read, configPath };
  }

  private async config(opened: Awaited<ReturnType<Project['open']>>): Promise<SiteConfig> {
    const { configPath, paths, texts, read } = opened;
    if (!configPath) {
      throw new NoConfigError('There is no frontmatter.json in this folder yet.');
    }
    await read([configPath]);
    await read([...configFiles(paths, configPath), ...localExtends(configPath, texts[configPath] ?? '')]);
    Object.assign(texts, await fetchExtends(remoteExtends(configPath, texts[configPath] ?? '')));
    const { raw } = rawConfig(configPath, texts);
    const code = dynamicConfigPath(configPath, raw);
    this.asksTrust = [...(code ? [`its settings are changed by “${code}”`] : []), ...(extensibilityScripts(raw).length > 0 ? ['it adds its own fields and views to this app'] : []), ...(placeholderScripts(raw) ? ['it runs a script to fill in new pages'] : runsAfterCreating(raw) ? ['it runs a script for new pages'] : [])];
    this.extensions = extensibilityScripts(raw).map((e) => (/^https:\/\//i.test(e) ? e : (join(dirname(configPath), stripWorkspace(e).replace(/^\.\//, '')) ?? ''))).filter((e) => /^https:/i.test(e) || (isSafePath(e) && /\.m?js$/i.test(e)));
    let dynamic: Parameters<typeof buildConfig>[2];
    if (code) {
      const ran = this.trusted ? await runDynamicConfig(this.root, code, raw) : null;
      dynamic = ran?.raw ? { raw: ran.raw } : { notice: ran ? `The site's own settings code (“${code}”) did not run: ${ran.error}.` : `This site changes its settings with its own code (“${code}”). That runs once you trust this folder.` };
    }
    const config = buildConfig(configPath, texts, dynamic);
    config.dataFiles = allDataFiles(config, paths);
    return config;
  }

  /** The version and the front matter of a text file, read once per change. */
  private async look(entry: Entry): Promise<Known | null> {
    const before = this.known.get(entry.path);
    if (before && before.size === entry.size && before.mtime === entry.mtime) {
      return before;
    }
    const bytes = await readBytes(this.root, entry.path);
    if (!bytes) {
      return null;
    }
    const now = { size: entry.size, mtime: entry.mtime, sha: blobSha(bytes), head: frontMatterHead(decode(bytes)) };
    this.known.set(entry.path, now);
    return now;
  }

  /** `known` are versions of pages the window still has. Their text is not sent again. */
  async load(known = new Set<string>()): Promise<SiteAnswer> {
    const opened = await this.open();
    const config = await this.config(opened);
    const pages = pagesOf(opened.entries, config);
    const looked: Array<{ path: string; sha: string; head?: string }> = [];
    for (let i = 0; i < pages.length; i += 128) {
      const group = await Promise.all(pages.slice(i, i + 128).map(async (e) => ({ path: e.path, found: await this.look(e) })));
      looked.push(...group.flatMap(({ path, found }) => (found ? [{ path, sha: found.sha, ...(known.has(found.sha) ? {} : { head: found.head }) }] : [])));
    }
    const database = mediaDatabase(config);
    const meta = mediaMeta(await this.text(database), config.root);
    const data = new Set(config.dataFiles.map((d) => d.file));
    const dataFiles = await Promise.all(opened.entries.filter((e) => data.has(e.path)).map(async (e) => ({ path: e.path, sha: (await this.look(e))?.sha })));
    return {
      owner: 'local',
      repo: this.id,
      branch: await this.branch(),
      mounts: [],
      canPush: true,
      runner: true,
      local: { name: this.name, folder: this.root, platform: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux', trusted: this.trusted, asksTrust: this.trusted ? [] : this.asksTrust, extensions: this.trusted ? await this.extensionUrls() : [] },
      config,
      pages: looked,
      media: opened.entries.filter((e) => isSiteMedia(e.path, config)).map((e) => ({ path: e.path, sha: statSha(e), meta: meta(e.path), modified: e.mtime })),
      data: dataFiles.filter((d): d is { path: string; sha: string } => !!d.sha),
      templates: templatesOf(opened.entries.map((e) => e.path), config),
      pins: (await this.pinned(config)).pins,
    };
  }

  /** The version of a file as it is on disk now; null when it is not there. */
  async current(path: string): Promise<string | null> {
    const [entry] = await this.stat([path]);
    if (!entry) {
      return null;
    }
    if (isMedia(path)) {
      return statSha(entry);
    }
    return (await this.look(entry))?.sha ?? null;
  }

  private async stat(paths: string[]): Promise<Array<Entry | null>> {
    return Promise.all(
      paths.map(async (path) => {
        const file = await locate(this.root, path).catch(() => null);
        const info = file ? await lstat(file).catch(() => null) : null;
        return info?.isFile() ? { path, size: info.size, mtime: Math.round(info.mtimeMs) } : null;
      }),
    );
  }

  /** The files that were listed last. Only those can be looked at. */
  private listed = new Set<string>();

  /** Every file of the site, for the tree. What Git ignores is not in it, such as a file with keys. */
  async files(): Promise<SiteFile[]> {
    const entries = (await listFiles(this.root)).filter((e) => isReadablePath(e.path));
    this.listed = new Set(entries.map((e) => e.path));
    return entries;
  }

  /** What is in one of them, to read. Null when it is not there. */
  async content(path: string): Promise<FileContent | null> {
    if (!this.listed.has(path)) {
      await this.files();
    }
    const [entry] = this.listed.has(path) ? await this.stat([path]) : [null];
    if (!entry) {
      return null;
    }
    if (entry.size > MAX_SHOWN) {
      return { kind: 'large' };
    }
    const bytes = await readBytes(this.root, path);
    // As Git tells them apart: text has no zeros in it.
    return bytes && (bytes.subarray(0, 8000).includes(0) ? { kind: 'binary' } : { kind: 'text', text: decode(bytes) });
  }

  async page(path: string): Promise<{ sha: string; text: string } | null> {
    const bytes = await readBytes(this.root, path);
    return bytes ? { sha: blobSha(bytes), text: decode(bytes) } : null;
  }

  /** Write files. Nothing is written when one of them changed on disk since it was opened. */
  async save(files: FileChange[]): Promise<{ commitSha: string; shas: Record<string, string> }> {
    if (!isChangeList(files)) {
      throw new BadRequest('Invalid list of files.');
    }
    // Data files can have any name, so only the ones named in the site's settings count.
    const others = files.filter((f) => !isWritablePath(f.path) && !(f.remove && isMedia(f.path)));
    if (others.length > 0) {
      const config = await this.config(await this.open());
      if (!others.every((f) => !f.remove && basename(f.path) !== 'frontmatter.json' && typeof f.content === 'string' && config.dataFiles.some((d) => d.file === f.path))) {
        throw new BadRequest(`“${others[0].path}” can not be saved from here.`);
      }
    }
    const now = await Promise.all(files.map((f) => this.current(f.path)));
    const moved = files.filter((f, i) => now[i] !== f.baseSha);
    if (moved.length > 0) {
      throw new ConflictError(moved.map((f) => f.path));
    }
    const shas: Record<string, string> = {};
    for (const f of files) {
      if (f.remove) {
        await removeFile(this.root, f.path);
        this.known.delete(f.path);
        continue;
      }
      await writeBytes(this.root, f.path, f.base64 !== undefined ? Buffer.from(f.base64, 'base64') : Buffer.from(f.content ?? '', 'utf8'));
      shas[f.path] = (await this.current(f.path))!;
    }
    return { commitSha: '', shas };
  }

  /** Rename or move a page, or the folder it is the index of. Never over something else.
   *  `links`: what points at it follows, and what it points at from its own folder too. */
  async move(from: string, to: string, links = false): Promise<{ changed: string[] }> {
    const isPage = (p: string) => isWritablePath(p) && !isMedia(p);
    if (!isSafePath(from) || !isSafePath(to) || !from || !to || from === to) {
      throw new BadRequest('This name can not be used.');
    }
    const opened = await this.open();
    const config = await this.config(opened);
    const pages = pagesOf(opened.entries, config).map((p) => p.path);
    const single = pages.includes(from);
    if (single ? !isPage(to) || extname(from) !== extname(to) : !pages.some((p) => isInside(from, p)) || holdsPages(from, config) || isInside(from, to)) {
      throw new BadRequest('Only a page can be renamed or moved from here.');
    }
    const [source, target] = await Promise.all([locate(this.root, from), locate(this.root, to)]);
    if (!single && existsSync(at(source, '.git'))) {
      throw new BadRequest('This folder is a Git repository of its own, so it stays where it is.');
    }
    const [is, there] = await Promise.all([lstat(source), lstat(target).catch(() => null)]);
    // On a disk that ignores capitals, a name that only differs in those is the same file.
    if (there && !(there.ino === is.ino && there.dev === is.dev && from.toLowerCase() === to.toLowerCase())) {
      throw new BadRequest(`There already is something named “${basename(to)}” in that folder.`);
    }
    // All of it is worked out before anything is moved.
    const edits = links ? await this.followers(opened, config, from, to, single) : [];
    await mkdir(folderOf(target), { recursive: true });
    await rename(source, target);
    for (const f of edits) {
      await writeBytes(this.root, f.path, Buffer.from(f.text, 'utf8'));
    }
    const { pins } = await this.pinned(config);
    const next = pins.map((p) => afterMove(p, from, to));
    if (next.some((p, i) => p !== pins[i])) {
      await this.writePins(config, next);
    }
    return { changed: edits.map((f) => f.path) };
  }

  /** The files that have to change when a page moves, by where they are after that. */
  private async followers(opened: Awaited<ReturnType<Project['open']>>, config: SiteConfig, from: string, to: string, single: boolean): Promise<Array<{ path: string; text: string }>> {
    const files = await this.written(opened, config);
    const pages = new Set(pagesOf(opened.entries, config).map((p) => p.path));
    const there = new Set(opened.paths);
    const goes = (path: string) => path === from || (!single && isInside(from, path));
    const moves = files.filter((f) => pages.has(f.path) && goes(f.path)).map((f) => pageMove(f.text, f.path, afterMove(f.path, from, to), config));
    // An address that another page has too says nothing about which of them a link is for.
    const taken = new Set(files.filter((f) => pages.has(f.path) && !goes(f.path)).map((f) => addressOfPage(f.text, f.path, config)));
    const known = moves.map((m) => (taken.has(m.before) ? { ...m, before: '' } : m));
    return files.flatMap(({ path, text }) => {
      const at = goes(path) ? afterMove(path, from, to) : path;
      const own = at === path ? text : rebase(text, path, at, single ? '' : from, (p) => there.has(p)).text;
      const next = repointPages(own, at, known, config).text;
      return next === text ? [] : [{ path: at, text: next }];
    });
  }

  /** The pages and data files with a link to this page, and how many each has. */
  async linksTo(path: string): Promise<Array<{ path: string; count: number }>> {
    const opened = await this.open();
    const config = await this.config(opened);
    const files = await this.written(opened, config);
    const own = files.find((f) => f.path === path);
    if (!own) {
      return [];
    }
    const page = pageMove(own.text, path, path, config);
    // The last part of each way to write it first: that is quick, and rules out nearly every page.
    const names = [basename(path), page.slugBefore, page.before.slice(page.before.lastIndexOf('/') + 1)].filter(Boolean).flatMap((n) => [n, encodeURIComponent(n)]);
    return files.filter((f) => f !== own && names.some((n) => f.text.includes(n))).map((f) => ({ path: f.path, count: linksTo(f.text, f.path, page, config) })).filter((f) => f.count > 0);
  }

  /** Every page with its whole text, to look all of them over. */
  async allTexts(): Promise<Record<string, string>> {
    const opened = await this.open();
    const config = await this.config(opened);
    const pages = new Set(pagesOf(opened.entries, config).map((p) => p.path));
    return Object.fromEntries((await this.written(opened, config)).filter((f) => pages.has(f.path)).map((f) => [f.path, f.text]));
  }

  /** Give an image the title, alt text and caption of another one, in the extension's database. */
  async copyMeta(from: string, to: string): Promise<void> {
    if (![from, to].every((p) => isSafePath(p) && isMedia(p))) {
      throw new BadRequest('Only a media file has these details.');
    }
    const config = await this.config(await this.open());
    const file = mediaDatabase(config);
    const text = await this.text(file);
    const next = text && copyMediaMeta(text, config.root, from, to);
    if (next) {
      await writeBytes(this.root, file, Buffer.from(next, 'utf8'));
    }
  }

  /** Set the title, alt text and caption of an image, where the extension keeps them too. */
  async setMeta(path: string, meta: MediaMeta): Promise<void> {
    if (!isSafePath(path) || !isMedia(path)) {
      throw new BadRequest('Only a media file has these details.');
    }
    const config = await this.config(await this.open());
    const file = mediaDatabase(config);
    const next = setMediaMeta(await this.text(file), config.root, path, meta);
    if (next === null) {
      throw new BadRequest(`“${file}” can not be read, so it is left as it is.`);
    }
    await writeBytes(this.root, file, Buffer.from(next, 'utf8'));
  }

  /** The pages and data files with their whole text. A file that did not change is not read again. */
  private async written(opened: Awaited<ReturnType<Project['open']>>, config: SiteConfig): Promise<Array<{ path: string; text: string }>> {
    const data = new Set(config.dataFiles.map((d) => d.file));
    const wanted = [...pagesOf(opened.entries, config), ...opened.entries.filter((e) => data.has(e.path))];
    const out: Array<{ path: string; text: string }> = [];
    for (let i = 0; i < wanted.length; i += 128) {
      const group = await Promise.all(wanted.slice(i, i + 128).map(async ({ path, size, mtime }) => {
        const before = this.texts.get(path);
        if (before && before.size === size && before.mtime === mtime) {
          return { path, text: before.text };
        }
        const text = await this.text(path);
        if (text !== undefined) {
          this.texts.set(path, { size, mtime, text });
        }
        return text === undefined ? null : { path, text };
      }));
      out.push(...group.filter((f) => f !== null));
    }
    return out;
  }

  /** Pages with all of these words in their text, with a piece of it around the first one. */
  async search(query: string): Promise<Record<string, string>> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 20);
    if (words.length === 0) {
      return {};
    }
    const opened = await this.open();
    const config = await this.config(opened);
    const found: Record<string, string> = {};
    for (const { path, text } of await this.written(opened, config)) {
      const low = text.toLowerCase();
      if (!words.every((w) => low.includes(w) || path.toLowerCase().includes(w))) {
        continue;
      }
      const start = frontMatterHead(text).length;
      const at = words.map((w) => low.indexOf(w, start)).find((n) => n >= 0) ?? -1;
      // Lower case can have another length in a few languages; then the piece is a bit off.
      const from = at < 0 ? -1 : Math.max(start, text.lastIndexOf(' ', Math.max(start, at - 50)) + 1);
      found[path] = at < 0 ? '' : `${from > start ? '…' : ''}${text.slice(from, at + 110).replace(/\s+/g, ' ').trim()}${text.slice(at + 110).trim() ? '…' : ''}`;
    }
    return found;
  }

  /** The pages and data files that point at each of these images. */
  async uses(images: string[]): Promise<Record<string, string[]>> {
    const opened = await this.open();
    const config = await this.config(opened);
    const files = await this.written(opened, config);
    return Object.fromEntries(images.filter((p) => isSafePath(p) && isMedia(p)).slice(0, 200).map((image) => {
      // The name first: that is quick, and rules out nearly every page.
      const names = [basename(image), encodeURIComponent(basename(image)), basename(image).replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')];
      return [image, files.filter((f) => names.some((n) => f.text.includes(n)) && mentions(f.text, f.path, image, config) > 0).map((f) => f.path)];
    }));
  }

  /** Give an image another name, or another folder. Its details move along, and the pages that show it point at the new name.
   *  `made`: the same picture as a file of another kind, which takes its place. */
  async renameMedia(from: string, name: string, folder = dirname(from), made?: { kind: string; sha: string; bytes: Buffer }): Promise<{ path: string; changed: string[] }> {
    const opened = await this.open();
    const config = await this.config(opened);
    const dot = basename(from).lastIndexOf('.');
    // Only moved: its name stays as it is, whatever is in it.
    const wanted = name.trim() ? clean(name.trim()) : basename(from).slice(0, dot);
    if (!opened.paths.includes(from) || !isSiteMedia(from, config) || dot < 1) {
      throw new BadRequest('This image is no longer in the folder.');
    }
    // On a Mac "a.PNG" and "a.png" are one file, which would be removed after it is written.
    if (made && from.slice(from.lastIndexOf('.') + 1).toLowerCase() === made.kind) {
      throw new BadRequest('This image already is of that kind.');
    }
    if (made && (!isImage(from) || (await this.current(from)) !== made.sha)) {
      throw new ConflictError([from]);
    }
    if (folder !== dirname(from) && (!isSafePath(folder) || !holdsMedia(folder, config))) {
      throw new BadRequest('Images in that folder would not be on your site.');
    }
    const to = wanted && join(folder, wanted + (made ? `.${made.kind}` : basename(from).slice(dot)));
    if (!to || !isSafePath(to)) {
      throw new BadRequest('Use letters and numbers for the name.');
    }
    if (to === from) {
      return { path: from, changed: [] };
    }
    const [source, target] = await Promise.all([locate(this.root, from), locate(this.root, to)]);
    const [is, there] = await Promise.all([lstat(source), lstat(target).catch(() => null)]);
    if (there && !(there.ino === is.ino && there.dev === is.dev && from.toLowerCase() === to.toLowerCase())) {
      throw new BadRequest(`There already is a file named “${basename(to)}” in that folder.`);
    }
    // All of it is worked out before anything is written.
    const files = (await this.written(opened, config)).map((f) => ({ path: f.path, ...repoint(f.text, f.path, from, to, config) })).filter((f) => f.count > 0);
    const database = mediaDatabase(config);
    const text = await this.text(database);
    const details = text && copyMediaMeta(text, config.root, from, to, true);
    if (made) {
      await writeBytes(this.root, to, made.bytes);
    } else {
      await mkdir(dirname(target), { recursive: true });
      await rename(source, target);
    }
    for (const f of files) {
      await writeBytes(this.root, f.path, Buffer.from(f.text, 'utf8'));
    }
    if (details) {
      await writeBytes(this.root, database, Buffer.from(details, 'utf8'));
    }
    if (made) {
      // Last: until everything points at the new one, the original is still there.
      await removeFile(this.root, from);
      this.known.delete(from);
    }
    return { path: to, changed: files.map((f) => f.path) };
  }

  /** Change the site's own list of tags, categories or other terms, in whichever file it is.
   *  Without `from`, `to` is added. The pages are changed by the window, as any other edit. */
  async saveTerms(kind: string, from: string[], to: string | null, add: string[] = []): Promise<void> {
    const added = [...add, ...(from.length === 0 && to !== null ? [to] : [])];
    const opened = await this.open();
    const config = await this.config(opened);
    const change = (list: unknown[]) => {
      const names = list.filter((t): t is string => typeof t === 'string');
      const extra = [...new Set(added)].filter((n) => !names.includes(n));
      return from.length > 0 ? swapTerms(names, from, to) : extra.length === 0 ? names : [...names, ...extra].sort((a, b) => a.localeCompare(b));
    };
    const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);
    const edits: Array<{ path: string; text: string }> = [];
    let known = false;
    const own = kind === 'tags' || kind === 'categories';
    const database = mediaDatabase(config).replace(/[^/]+$/, 'taxonomyDb.json');
    const dbText = own ? await this.text(database) : undefined;
    if (dbText !== undefined) {
      const db = readSettings(dbText);
      if (!db) {
        throw new BadRequest(`“${database}” can not be read, so it is left as it is.`);
      }
      const list = (db.taxonomy as Record<string, unknown> | undefined)?.[kind];
      const before = Array.isArray(list) ? list : [];
      const after = change(before);
      known = true;
      if (!same(before, after)) {
        edits.push({ path: database, text: setAt(dbText, ['taxonomy', kind], after) });
      }
    }
    for (const { path } of await this.settingsFiles(opened)) {
      const text = await this.text(path);
      const raw = text === undefined ? null : readSettings(text);
      if (!raw) {
        continue;
      }
      const lists: Array<{ at: Array<string | number>; list: unknown }> = own
        ? [{ at: [`frontMatter.taxonomy.${kind}`], list: raw[`frontMatter.taxonomy.${kind}`] }]
        : [
            // Split settings have one taxonomy in a file.
            ...(raw.id === kind ? [{ at: ['options'], list: raw.options }] : []),
            ...(Array.isArray(raw['frontMatter.taxonomy.customTaxonomy']) ? (raw['frontMatter.taxonomy.customTaxonomy'] as Array<Record<string, unknown>>).flatMap((t, i) => (t?.id === kind ? [{ at: ['frontMatter.taxonomy.customTaxonomy', i, 'options'], list: t.options }] : [])) : []),
          ];
      let next = text!;
      for (const { at: place, list } of lists) {
        // A taxonomy of the site's own can be there without any names yet.
        if ((Array.isArray(list) || (!own && list === undefined && added.length > 0)) && !(known && from.length === 0)) {
          known = true;
          const before = Array.isArray(list) ? list : [];
          const after = change(before);
          next = same(before, after) ? next : setAt(next, place, after);
        }
      }
      if (next !== text) {
        edits.push({ path, text: next });
      }
    }
    if (!known && added.length > 0) {
      if (!own) {
        throw new BadRequest(`The list “${kind}” is in a place that can’t be changed from here, such as another website.`);
      }
      edits.push({ path: database, text: JSON.stringify({ taxonomy: { [kind]: change([]) } }, null, 2) });
    }
    for (const { path, text } of edits) {
      await writeBytes(this.root, path, Buffer.from(text, 'utf8'));
    }
  }

  /** The pinned pages, in the file the extension keeps them in too. */
  private async pinned(config: SiteConfig): Promise<{ file: string; text: string; broken: boolean; pins: string[] }> {
    const file = mediaDatabase(config).replace(/[^/]+$/, 'pinnedItemsDb.json');
    const text = await this.text(file);
    const found = readSettings(text?.trim() || '{}');
    const all = found ?? {};
    const prefix = config.root ? `${config.root}/` : '';
    const list = Array.isArray(all.pinned) ? all.pinned.filter((p): p is string => typeof p === 'string') : [];
    return { file, text: text?.trim() || '{}', broken: !found, pins: list.map((p) => prefix + stripWorkspace(p).replace(/^\.?\//, '')) };
  }

  private async writePins(config: SiteConfig, pins: string[]): Promise<void> {
    const { file, text: before, broken } = await this.pinned(config);
    if (broken) {
      throw new BadRequest(`“${file}” can not be read, so it is left as it is.`);
    }
    const own = (p: string) => (config.root && isInside(config.root, p) ? p.slice(config.root.length + 1) : p);
    const text = setAt(before, ['pinned'], [...new Set(pins)].map((p) => `[[workspace]]/${own(p)}`));
    await writeBytes(this.root, file, Buffer.from(text, 'utf8'));
  }

  async pin(path: string, pinned: boolean): Promise<string[]> {
    if (!isSafePath(path) || !isWritablePath(path)) {
      throw new BadRequest('Only a page can be pinned.');
    }
    const config = await this.config(await this.open());
    const { pins } = await this.pinned(config);
    const next = [...pins.filter((p) => p !== path), ...(pinned ? [path] : [])];
    await this.writePins(config, next);
    return next;
  }

  /** The text of a script, to change it here. */
  async script(path: string): Promise<{ sha: string; text: string } | null> {
    return isScriptPath(path) ? this.page(path) : null;
  }

  async saveScript(path: string, baseSha: string | null, text: string): Promise<{ sha: string }> {
    if (!isScriptPath(path)) {
      throw new BadRequest('A script is a file in the folder of the site that ends with .mjs, .js, .py or .sh.');
    }
    if (((await this.page(path))?.sha ?? null) !== baseSha) {
      throw new ConflictError([path]);
    }
    await writeBytes(this.root, path, Buffer.from(text, 'utf8'));
    return { sha: blobSha(Buffer.from(text, 'utf8')) };
  }

  /** Where the window loads the site's scripts from. A file's address changes with the file. */
  private extensionUrls(): Promise<string[]> {
    return Promise.all(
      this.extensions.map(async (e) => {
        if (/^https:/i.test(e)) {
          return e;
        }
        const [entry] = await this.stat([e]);
        return `/api/local/ext?repo=${encodeURIComponent(this.id)}&path=${encodeURIComponent(e)}&v=${entry ? `${entry.mtime}-${entry.size}` : 0}`;
      }),
    );
  }

  /** Whether the window may load scripts of the site, which need a wider content policy. */
  async loadsExtensions(): Promise<boolean> {
    if (!this.trusted) {
      return false;
    }
    await this.config(await this.open()).catch(() => null);
    return this.extensions.length > 0;
  }

  /** The files the settings are in: the main one first, then what it extends, then the split ones. */
  private async settingsFiles(opened: Awaited<ReturnType<Project['open']>>): Promise<Array<{ path: string; kind: 'extends' | 'split' }>> {
    const { configPath, paths, texts, read } = opened;
    if (!configPath) {
      return [];
    }
    await read([configPath]);
    const has = new Set(paths);
    const extended = localExtends(configPath, texts[configPath] ?? '').filter((p) => has.has(p));
    const split = configFiles(paths, configPath).filter((p) => p !== configPath && !p.endsWith('/database/taxonomyDb.json'));
    return [{ path: configPath, kind: 'extends' as const }, ...extended.map((path) => ({ path, kind: 'extends' as const })), ...split.filter((p) => !extended.includes(p)).map((path) => ({ path, kind: 'split' as const }))];
  }

  async settingsInfo(): Promise<SettingsInfo> {
    const opened = await this.open();
    if (opened.configPath) {
      await this.config(opened).catch(() => null);
    }
    const info = await gatherSettings(opened);
    const sha = opened.configPath ? ((await this.page(opened.configPath))?.sha ?? null) : null;
    const others = await Promise.all((await this.settingsFiles(opened)).slice(1).map(async ({ path, kind }) => ({ path, kind, ...(await this.page(path)) })));
    return { branch: await this.branch(), canPush: true, sha, ...info, others: others.filter((o): o is Required<typeof o> => typeof o.sha === 'string') };
  }

  async saveSettings(path: string, baseSha: string | null, text: string): Promise<{ sha: string }> {
    const opened = await this.open();
    const expected = opened.configPath ?? 'frontmatter.json';
    const allowed = [expected, ...(await this.settingsFiles(opened)).map((f) => f.path)];
    if (!allowed.includes(path) || !isSafePath(path) || !path.endsWith('.json')) {
      throw new BadRequest(`The settings of this site are in “${expected}”.`);
    }
    const before = await this.page(path);
    if ((before?.sha ?? null) !== baseSha) {
      throw new ConflictError([path]);
    }
    await writeBytes(this.root, path, Buffer.from(text, 'utf8'));
    return { sha: blobSha(Buffer.from(text, 'utf8')) };
  }
}
