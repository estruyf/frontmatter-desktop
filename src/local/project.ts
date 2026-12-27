// One site in a folder on this computer: the same answers the GitHub backend gives, read
// from and written to disk.

import { allDataFiles, buildConfig, configFiles, dynamicConfigPath, extensibilityScripts, findConfigFile, localExtends, NoConfigError, rawConfig, remoteExtends, stripWorkspace } from '../core/config';
import { isChangeList } from '../core/changes';
import { frontMatterHead } from '../core/frontmatter';
import { copyMediaMeta, mediaMeta } from '../core/media';
import { afterMove, holdsPages } from '../core/move';
import { basename, extname, isInside, isMedia, isSafePath, isScriptPath, isWritablePath } from '../core/paths';
import { gatherSettings } from '../core/settingsInfo';
import { isSiteMedia, mediaDatabase, pagesOf } from '../core/site';
import type { FileChange, SettingsInfo, SiteAnswer, SiteConfig } from '../core/types';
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

interface Known {
  size: number;
  mtime: number;
  sha: string;
  head?: string;
}

export class Project {
  /** What was read before, by path, so that an unchanged file is not read again. */
  private known = new Map<string, Known>();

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
    this.asksTrust = [...(code ? [`its settings are changed by “${code}”`] : []), ...(extensibilityScripts(raw).length > 0 ? ['it adds its own fields and views to this app'] : [])];
    this.extensions = extensibilityScripts(raw).map((e) => (/^https:\/\//i.test(e) ? e : stripWorkspace(e).replace(/^\.\//, ''))).filter((e) => /^https:/i.test(e) || (isSafePath(e) && /\.m?js$/i.test(e)));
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
    const pages = pagesOf(opened.entries, config, Infinity);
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
      private: true,
      canPush: true,
      runner: true,
      local: { name: this.name, folder: this.root, platform: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux', trusted: this.trusted, asksTrust: this.trusted ? [] : this.asksTrust, extensions: this.trusted ? await this.extensionUrls() : [] },
      config,
      pages: looked,
      media: opened.entries.filter((e) => isSiteMedia(e.path, config)).map((e) => ({ path: e.path, sha: statSha(e), meta: meta(e.path) })),
      data: dataFiles.filter((d): d is { path: string; sha: string } => !!d.sha),
      drafts: [],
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

  /** Rename or move a page, or the folder it is the index of. Never over something else. */
  async move(from: string, to: string): Promise<void> {
    const isPage = (p: string) => isWritablePath(p) && !isMedia(p);
    if (!isSafePath(from) || !isSafePath(to) || !from || !to || from === to) {
      throw new BadRequest('This name can not be used.');
    }
    const opened = await this.open();
    const config = await this.config(opened);
    const pages = pagesOf(opened.entries, config, Infinity).map((p) => p.path);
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
    await mkdir(folderOf(target), { recursive: true });
    await rename(source, target);
    const { pins } = await this.pinned(config);
    const next = pins.map((p) => afterMove(p, from, to));
    if (next.some((p, i) => p !== pins[i])) {
      await this.writePins(config, next);
    }
  }

  /** Give an image the title, alt text and caption of another one, in the extension's database. */
  async copyMeta(from: string, to: string): Promise<void> {
    if (![from, to].every((p) => isSafePath(p) && isMedia(p))) {
      throw new BadRequest('Only an image or a video has a caption.');
    }
    const config = await this.config(await this.open());
    const file = mediaDatabase(config);
    const text = await this.text(file);
    const next = text && copyMediaMeta(text, config.root, from, to);
    if (next) {
      await writeBytes(this.root, file, Buffer.from(next, 'utf8'));
    }
  }

  /** The pinned pages, in the file the extension keeps them in too. */
  private async pinned(config: SiteConfig): Promise<{ file: string; all: Record<string, unknown>; broken: boolean; pins: string[] }> {
    const file = mediaDatabase(config).replace(/[^/]+$/, 'pinnedItemsDb.json');
    const text = await this.text(file);
    let all: Record<string, unknown> = {};
    let broken = false;
    try {
      const found: unknown = JSON.parse(text?.trim() || '{}');
      broken = !found || typeof found !== 'object' || Array.isArray(found);
      all = broken ? {} : (found as Record<string, unknown>);
    } catch {
      broken = true;
    }
    const prefix = config.root ? `${config.root}/` : '';
    const list = Array.isArray(all.pinned) ? all.pinned.filter((p): p is string => typeof p === 'string') : [];
    return { file, all, broken, pins: list.map((p) => prefix + stripWorkspace(p).replace(/^\.?\//, '')) };
  }

  private async writePins(config: SiteConfig, pins: string[]): Promise<void> {
    const { file, all, broken } = await this.pinned(config);
    if (broken) {
      throw new BadRequest(`“${file}” can not be read, so it is left as it is.`);
    }
    const own = (p: string) => (config.root && isInside(config.root, p) ? p.slice(config.root.length + 1) : p);
    const text = JSON.stringify({ ...all, pinned: [...new Set(pins)].map((p) => `[[workspace]]/${own(p)}`) }, null, 2);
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
