// The site as the screens share it: pages, images and data files, kept up to date after a save.

import { resolveImage } from '../core/media';
import { frontMatterHead, parseFile, sameValue, updateFile } from '../core/frontmatter';
import { isImage } from '../core/paths';
import type { FileChange, FrontMatterData, MediaFile, Site } from '../core/types';
import { assetUrl } from './api';
import type { Upload } from './images';

export interface Draft {
  /** null for a page that is not on GitHub yet. */
  sha: string | null;
  /** The file as it is on GitHub, which every edit is applied to when saving. */
  original: string;
  changes: FrontMatterData;
  body: string;
  uploads: Upload[];
  /** Raised when the text is replaced from outside, to restart the text editor. */
  revision: number;
}

export type SetDraft = (path: string, change: (d: Draft | undefined) => Draft | undefined) => void;
/** Called after files were saved to GitHub, with their new versions. */
export type Saved = (files: FileChange[], shas?: Record<string, string>) => void;

export const freshDraft = (sha: string | null, original: string, revision = 0): Draft => ({ sha, original, changes: {}, body: parseFile(original).body, uploads: [], revision });
export const isDirty = (d: Draft) => d.sha === null || Object.keys(d.changes).length > 0 || d.body !== parseFile(d.original).body;

/** The file as it would be saved now, or null when a change can't be written. */
export function draftText(d: Draft, site: Site): string | null {
  try {
    return updateFile(d.original, d.changes, d.body, site.config);
  } catch {
    return null;
  }
}

/** Take over a whole new version of the file, such as one a script wrote. */
export function withText(d: Draft, text: string): Draft {
  const [before, after] = [parseFile(d.original), parseFile(text)];
  if (!before.editable || !after.editable) {
    return { ...d, body: after.body, revision: d.revision + 1 };
  }
  const names = new Set([...Object.keys(before.data), ...Object.keys(after.data)]);
  const changes = Object.fromEntries([...names].filter((n) => !sameValue(before.data[n], after.data[n])).map((n) => [n, after.data[n]]));
  return { ...d, changes, body: after.body, revision: d.revision + 1 };
}

const put = (list: MediaFile[], path: string, sha: string) => [...list.filter((f) => f.path !== path), { path, sha }];

/** The site after a save. */
export function afterSave(site: Site, files: FileChange[], shas: Record<string, string>): Site {
  const next = { ...site };
  for (const f of files) {
    if (f.remove) {
      next.pages = next.pages.filter((p) => p.path !== f.path);
      next.media = next.media.filter((p) => p.path !== f.path);
    } else if (isImage(f.path)) {
      next.media = put(next.media, f.path, shas[f.path]);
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
