// Image paths: from what's written in a file to the file in the repo, and back.

import { readJsonc, setAt } from './jsonc';
import type { ContentType, MediaField, MediaMeta, SiteConfig } from './types';
import { basename, dirname, extname, isImage, isInside, isMedia, isSafePath, join, relative } from './paths';

/** The repo path an image value points at, or null when it's a URL or doesn't exist. */
export function resolveImage(value: string, filePath: string, config: SiteConfig, exists: (path: string) => boolean): string | null {
  if (!value || /^([a-z][a-z\d+.-]*:|\/\/)/i.test(value)) {
    return null;
  }
  let path = value.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // A literal % in a file name.
  }
  const candidates = [join(config.staticFolder, path), join(dirname(filePath), path), join(config.root, path)];
  return candidates.find((c): c is string => c !== null && exists(c)) ?? null;
}

/** What to write in `filePath` to reference the image at `imagePath`. */
export function imageValue(imagePath: string, filePath: string, type: ContentType, config: SiteConfig): string {
  const inContent = config.folders.some((f) => !f.path.includes('*') && isInside(f.path, imagePath));
  if (config.staticRelative || (type.pageBundle && inContent)) {
    return relative(dirname(filePath), imagePath);
  }
  const base = isInside(config.staticFolder, imagePath) ? config.staticFolder : config.root;
  const value = imagePath.slice(base ? base.length + 1 : 0);
  return config.frameworkId === 'hexo' ? value : `/${value}`;
}

/** A link to a file that is not an image. */
export const fileMarkdown = (value: string, text: string) => `[${text.replace(/[[\]]/g, '')}](${value.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`;

export const imageMarkdown = (value: string, alt = '') => `![${alt.replace(/[[\]]/g, '')}](${value.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`;

/** The order of folders: by name, but years and months with the latest first. A folder comes before what is in it. */
export function byFolder(a: string, b: string): number {
  const [x, y] = [a.split('/'), b.split('/')];
  const at = x.findIndex((name, i) => name !== y[i]);
  if (at < 0 || y[at] === undefined) {
    return x.length - y.length;
  }
  const dated = (name: string) => /^\d/.test(name);
  return Number(dated(y[at])) - Number(dated(x[at])) || x[at].localeCompare(y[at], undefined, { numeric: true }) * (dated(x[at]) ? -1 : 1);
}

/** The folder of a page, when its images belong next to it. */
export const bundleOf = (filePath: string, type: ContentType) => (type.pageBundle && /^_?index\./i.test(basename(filePath)) ? dirname(filePath) : undefined);

/** Where an image goes that is pasted or dropped in the text. */
export function mediaFolder(images: string[], filePath: string, type: ContentType, config: SiteConfig): string {
  const counts = new Map<string, number>();
  for (const i of images.filter((x) => isMedia(x) && isInside(config.staticFolder, x))) {
    counts.set(dirname(i), (counts.get(dirname(i)) ?? 0) + 1);
  }
  const busiest = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return bundleOf(filePath, type) ?? busiest ?? config.staticFolder;
}

/** The folder that holds all of these. */
function common(folders: string[]): string {
  const [first = '', ...rest] = folders;
  const parts = first ? first.split('/') : [];
  const same = rest.reduce((n, f) => {
    const other = f.split('/');
    const differs = parts.findIndex((p, i) => i < n && p !== other[i]);
    return differs < 0 ? n : differs;
  }, parts.length);
  return parts.slice(0, same).join('/');
}

/** Where browsing starts: usually the public folder, and higher when pages have images next to them. */
export const mediaTop = (media: string[], config: SiteConfig) => common([config.staticFolder, ...new Set(media.map(dirname))]);

/** Whether images belong in a folder: below the public folder, or next to the content. */
export const holdsMedia = (folder: string, config: SiteConfig) =>
  [config.staticFolder, ...config.folders.map((f) => f.path).filter((p) => !p.includes('*'))].some((f) => f === folder || isInside(f, folder));

export interface MediaFolder {
  path: string;
  /** Relative to the folder it is shown in. Folders with nothing but one folder are skipped. */
  name: string;
  /** Files in it, also deeper. */
  count: number;
}

/** What is directly in a folder. `empty` are folders that have no files yet. */
export function listFolder(media: string[], folder: string, empty: string[] = []): { folders: MediaFolder[]; files: string[] } {
  const files: string[] = [];
  const groups = new Map<string, { inside: string[]; count: number }>();
  const add = (inner: string, count: number) => {
    const name = inner.slice(folder ? folder.length + 1 : 0).split('/')[0];
    const group = groups.get(name) ?? { inside: [], count: 0 };
    group.inside.push(inner);
    group.count += count;
    groups.set(name, group);
  };
  for (const path of media) {
    if (dirname(path) === folder) {
      files.push(path);
    } else if (isInside(folder, path)) {
      add(dirname(path), 1);
    }
  }
  empty.filter((f) => f !== folder && isInside(folder, f)).forEach((f) => add(f, 0));
  const folders = [...groups.values()].map(({ inside, count }) => {
    const path = common(inside);
    return { path, name: path.slice(folder ? folder.length + 1 : 0), count };
  });
  folders.sort((a, b) => byFolder(a.name, b.name));
  return { folders, files };
}

export const MEDIA_ORDERS = [['modified', 'Last modified first'], ['name', 'Name, A to Z'], ['name-down', 'Name, Z to A']] as const;
export type MediaOrder = (typeof MEDIA_ORDERS)[number][0];

/** Files in the order someone asks for. Changed at the same moment, a higher number or date in the name is first. */
export function sortMedia(paths: string[], order: MediaOrder, modified: (path: string) => number): string[] {
  const byName = (a: string, b: string) => basename(a).localeCompare(basename(b), undefined, { numeric: true }) || a.localeCompare(b, undefined, { numeric: true });
  return [...paths].sort((a, b) => (order === 'name' ? byName(a, b) : order === 'name-down' ? byName(b, a) : modified(b) - modified(a) || byName(b, a)));
}

/** The path of a new folder; the name may have a `/` for a folder in a folder. */
export function newFolder(parent: string, name: string, existing: string[]): string {
  const parts = name.split('/').map((p) => p.trim()).filter(Boolean).map(clean);
  const path = join(parent, ...parts);
  if (parts.length === 0 || parts.some((p) => !p) || path === null || !isSafePath(path)) {
    throw new Error('Use letters and numbers for the name.');
  }
  // Two names that only differ in capitals are one folder on a Mac or Windows computer.
  const taken = path.toLowerCase();
  if (existing.some((f) => f.toLowerCase() === taken || isInside(taken, f.toLowerCase()))) {
    throw new Error('There already is a folder with this name.');
  }
  return path;
}

/** A name that works in any address. */
export const clean = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');

/** A clean, unused path for an upload. */
export function uploadPath(folder: string, name: string, exists: (path: string) => boolean): string {
  const ext = extname(name) || 'png';
  const stem = clean(basename(name).replace(/\.[^.]+$/, '')) || 'image';
  for (let i = 0; ; i++) {
    const path = join(folder, `${stem}${i ? `-${i}` : ''}.${ext}`) as string;
    if (!exists(path)) {
      return path;
    }
  }
}

/** Look up titles, alt texts and captions in the extension's media database, which nests
 *  lower-case folder names. */
export function mediaMeta(text: string | undefined, root: string): (path: string) => MediaMeta | undefined {
  // Without it, images only miss their saved captions.
  const db = (text && readDatabase(text)) || {};
  return (path) => {
    let node: unknown = db;
    for (const part of (root ? path.slice(root.length + 1) : path).toLowerCase().split('/')) {
      node = node && typeof node === 'object' && Object.hasOwn(node, part) ? (node as Record<string, unknown>)[part] : undefined;
    }
    if (!node || typeof node !== 'object') {
      return undefined;
    }
    const found = Object.fromEntries(Object.entries(node).filter(([, v]) => typeof v === 'string')) as MediaMeta;
    return Object.keys(found).length > 0 ? found : undefined;
  };
}

/** What every file has when the site says nothing about it, in the order to fill it in. */
const USUAL: MediaField[] = [
  { name: 'alt', title: 'What is in the picture?', single: true },
  { name: 'caption', title: 'Caption', single: true },
  { name: 'title', title: 'Title', single: true },
];

/** The details to fill in for a file: those of the site for this kind of file, or the usual ones. */
export function mediaFields(path: string, config: Pick<SiteConfig, 'mediaTypes'>): MediaField[] {
  const ending = extname(path).toLowerCase();
  const type = config.mediaTypes.find((t) => t.fileTypes?.includes(ending)) ?? config.mediaTypes.find((t) => !t.fileTypes);
  // A description is for who can't see a picture. Other files have no place for one.
  return (type?.fields ?? USUAL).filter((f) => f.name !== 'alt' || isImage(path) || !!type?.fileTypes);
}

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v);
const keysOf = (path: string, root: string) => (root ? path.slice(root.length + 1) : path).toLowerCase().split('/');

function readDatabase(text: string): Node | null {
  const db = readJsonc(text);
  return isNode(db) ? db : null;
}

const findIn = (db: Node, path: string[]) => path.reduce<unknown>((n, k) => (isNode(n) && Object.hasOwn(n, k) ? n[k] : undefined), db);

/** The database with what it has about `from` also at `to`, or null when there is nothing to copy.
 *  With `move`, it is no longer at `from`. */
export function copyMediaMeta(text: string, root: string, from: string, to: string, move = false): string | null {
  const db = readDatabase(text);
  const found = db && findIn(db, keysOf(from, root));
  if (!db || !isNode(found)) {
    return null;
  }
  // In the text itself, so that comments in it stay.
  const next = move ? setAt(text, keysOf(from, root), undefined) : text;
  const at = keysOf(to, root);
  return at.includes('__proto__') ? null : setAt(next, at, found);
}

/** The database with other details for an image. Null when the file can't be read, or the path can't be used. */
export function setMediaMeta(text: string | undefined, root: string, path: string, meta: MediaMeta): string | null {
  const db = readDatabase(text?.trim() || '{}');
  if (!db) {
    return null;
  }
  const keys = keysOf(path, root);
  const before = findIn(db, keys);
  // What else is known about the image stays.
  const next: Node = { ...(isNode(before) ? before : {}) };
  for (const name of new Set(['title', 'alt', 'caption', ...Object.keys(meta)])) {
    const value = meta[name]?.trim();
    if (value) {
      next[name] = value;
    } else {
      delete next[name];
    }
  }
  return keys.includes('__proto__') || Object.hasOwn(meta, '__proto__') ? null : setAt(text?.trim() || '{}', keys, next);
}
