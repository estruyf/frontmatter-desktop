// The site as the screens share it: pages, images and data files, kept up to date after a save.

import { resolveImage } from '../core/media';
import { frontMatterHead, frontMatterInside, parseFile, sameValue, updateFile, whatIsWrong, withInside } from '../core/frontmatter';
import { isMedia } from '../core/paths';
import type { FileChange, FrontMatterData, MediaFile, Site } from '../core/types';
import { assetUrl, getPage } from './api';
import type { Upload } from './images';

export interface Draft {
  /** null for a page that is not in the folder yet. */
  sha: string | null;
  /** The file as it is in the folder, which every edit is applied to when saving. */
  original: string;
  changes: FrontMatterData;
  /** The file with its front matter as someone typed that, comments and order included. The
   *  changes are to this one then, and not to the original. Its own text is that in `body`. */
  raw?: string;
  body: string;
  uploads: Upload[];
  /** Raised when the text is replaced from outside, to restart the text editor. */
  revision: number;
}

export type SetDraft = (path: string, change: (d: Draft | undefined) => Draft | undefined) => void;
/** Called after files were saved, with their new versions. `by`: the open page that saved itself, and goes on from there. */
export type Saved = (files: FileChange[], shas?: Record<string, string>, by?: string) => void;

export const freshDraft = (sha: string | null, original: string, revision = 0): Draft => ({ sha, original, changes: {}, body: parseFile(original).body, uploads: [], revision });
/** Whether it differs from the file: there are edits that exist only here. */
export const isDirty = (d: Draft) => d.sha === null || Object.keys(d.changes).length > 0 || (d.raw !== undefined && frontMatterHead(d.raw) !== frontMatterHead(d.original)) || d.body !== parseFile(d.original).body;

/** The file that the changes are to. */
export const baseOf = (d: Draft): string => d.raw ?? d.original;

const BOM = '\uFEFF';
/** The whole file as it is shown to change it by hand. */
export const wholeText = (d: Draft, site: Pick<Site, 'config'>): string => (draftText(d, site) ?? frontMatterHead(baseOf(d)) + d.body).replace(BOM, '').replace(/\r\n/g, '\n');

/** The page with its whole file typed by hand. */
export function withWhole(d: Draft, typed: string, site: Pick<Site, 'config'>): Draft {
  const plain = (s: string) => s.replace(BOM, '').replace(/\r\n/g, '\n');
  if (typed === plain(d.original)) {
    return { ...d, raw: undefined, changes: {}, body: parseFile(d.original).body };
  }
  const text = (d.original.startsWith(BOM) ? BOM : '') + (d.original.includes('\r\n') ? typed.replace(/\n/g, '\r\n') : typed);
  const { body } = parseFile(text);
  const now = draftText(d, site);
  if (now !== null && frontMatterHead(now) === frontMatterHead(text)) {
    return { ...d, body };
  }
  return { ...d, raw: text, changes: {}, body };
}

/** The page with its front matter typed by hand, without the lines around it. Emptied on a page that had none, those go too. */
export function withHead(d: Draft, typed: string, site: Pick<Site, 'config'>): Draft {
  const none = typed === '' && !frontMatterInside(d.original).there;
  return withWhole(d, none ? d.body : withInside(wholeText(d, site), typed), site);
}

/** The same edits, as fields that are different. Comments and order that were typed are not in
 *  there, so this is only for putting them on top of what someone else saved. */
export function asChanges(d: Draft): Draft {
  if (d.raw === undefined) {
    return d;
  }
  const [before, after] = [parseFile(d.original), parseFile(d.raw)];
  if (!before.editable || !after.editable) {
    return d;
  }
  const data: FrontMatterData = { ...after.data, ...d.changes };
  const names = new Set([...Object.keys(before.data), ...Object.keys(data)]);
  return { ...d, raw: undefined, changes: Object.fromEntries([...names].filter((n) => !sameValue(before.data[n], data[n])).map((n) => [n, data[n]])) };
}

/** What is wrong in front matter that was typed here, so that it can't be saved. */
export function brokenIn(d: Draft): ReturnType<typeof whatIsWrong> {
  if (d.raw !== undefined) {
    return whatIsWrong((frontMatterHead(d.raw) + d.body).replace(BOM, '').replace(/\r\n/g, '\n'));
  }
  // Front matter that was not there yet is only the start of one while it is typed.
  return frontMatterHead(d.original) || !/^(---|\+\+\+)/.test(d.body) || d.body === parseFile(d.original).body ? null : whatIsWrong(d.body);
}

/** The file as it would be saved now, or null when a change can't be written. */
export function draftText(d: Draft, site: Pick<Site, 'config'>): string | null {
  try {
    return updateFile(baseOf(d), d.changes, d.body, site.config);
  } catch {
    return null;
  }
}

/** Open a page as it is in the folder. */
export async function openPage(site: Site, path: string): Promise<Draft> {
  const { sha, text } = await getPage(site, path);
  return freshDraft(sha, text);
}

/** Take over a whole new version of the file, such as one a script wrote. */
export function withText(d: Draft, text: string): Draft {
  const [before, after] = [parseFile(baseOf(d)), parseFile(text)];
  if (d.raw !== undefined && !before.editable) {
    return { ...d, raw: text, changes: {}, body: after.body, revision: d.revision + 1 };
  }
  if (!before.editable || !after.editable) {
    return { ...d, body: after.body, revision: d.revision + 1 };
  }
  const names = new Set([...Object.keys(before.data), ...Object.keys(after.data)]);
  const changes = Object.fromEntries([...names].filter((n) => !sameValue(before.data[n], after.data[n])).map((n) => [n, after.data[n]]));
  return { ...d, changes, body: after.body, revision: d.revision + 1 };
}

const put = (list: MediaFile[], path: string, sha: string) => [...list.filter((f) => f.path !== path), { ...list.find((f) => f.path === path), path, sha }];

/** The site after a save. */
export function afterSave(site: Site, files: FileChange[], shas: Record<string, string>): Site {
  const next = { ...site };
  for (const f of files) {
    if (f.remove) {
      next.pages = next.pages.filter((p) => p.path !== f.path);
      next.media = next.media.filter((p) => p.path !== f.path);
    } else if (isMedia(f.path)) {
      next.media = put(next.media, f.path, shas[f.path]).map((m) => (m.path === f.path ? { ...m, modified: Date.now() } : m));
    } else if (site.config.dataFiles.some((d) => d.file === f.path)) {
      next.data = put(next.data, f.path, shas[f.path]);
    } else {
      const text = f.content ?? new TextDecoder().decode(Uint8Array.from(atob(f.base64 ?? ''), (c) => c.charCodeAt(0)));
      next.pages = [...next.pages.filter((p) => p.path !== f.path), { path: f.path, sha: shas[f.path], head: frontMatterHead(text) }];
    }
  }
  return next;
}

export const shaOf = (site: Site, path: string): string | null =>
  [...site.pages, ...site.media, ...site.data].find((f) => f.path === path)?.sha ?? null;

/** Something an <img> can show for an image value in a page. */
export function imageUrl(site: Site, value: unknown, page: string): string | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string' || !text) {
    return null;
  }
  if (/^(https:)?\/\//i.test(text)) {
    return text;
  }
  const found = resolveImage(text, page, site.config, (p) => mediaIndex(site).has(p));
  return found && assetUrl(site, found, mediaIndex(site).get(found)!);
}

const indexes = new WeakMap<MediaFile[], Map<string, string>>();
export function mediaIndex(site: Site): Map<string, string> {
  let map = indexes.get(site.media);
  if (!map) {
    map = new Map(site.media.map((m) => [m.path, m.sha]));
    indexes.set(site.media, map);
  }
  return map;
}

export const stored = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
};
export const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing: the choice lasts until the tab closes.
  }
};
