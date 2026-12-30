// The site as the screens share it: pages, images and data files, kept up to date after a save.

import { resolveImage } from '../core/media';
import { frontMatterHead, parseFile, sameValue, updateFile, whatIsWrong } from '../core/frontmatter';
import { isMedia } from '../core/paths';
import type { FileChange, FrontMatterData, MediaFile, Site } from '../core/types';
import { assetUrl, getAsset, getDraft, getPage } from './api';
import { toBase64, type Upload } from './images';

export interface Draft {
  /** null for a page that is not on GitHub yet. */
  sha: string | null;
  /** The file as it is on GitHub, which every edit is applied to when saving. */
  original: string;
  changes: FrontMatterData;
  /** The file with its front matter as someone typed that, comments and order included. The
   *  changes are to this one then, and not to the original. Its own text is that in `body`. */
  raw?: string;
  body: string;
  uploads: Upload[];
  /** The version saved as a draft on GitHub, if there is one. */
  stored?: { commit: string; text: string | null };
  /** Raised when the text is replaced from outside, to restart the text editor. */
  revision: number;
}

export type SetDraft = (path: string, change: (d: Draft | undefined) => Draft | undefined) => void;
/** Called after files were saved to GitHub, with their new versions. */
export type Saved = (files: FileChange[], shas?: Record<string, string>) => void;

export const freshDraft = (sha: string | null, original: string, revision = 0): Draft => ({ sha, original, changes: {}, body: parseFile(original).body, uploads: [], revision });
/** Whether it differs from what is published. */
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

/** Whether there are edits that exist only in this tab. */
export const isUnsaved = (d: Draft, site: Site) => (d.stored ? d.stored.text === null || draftText(d, site) !== d.stored.text : isDirty(d));

/** Open a page: its draft when it has one, and else the published version. */
export async function openPage(site: Site, path: string, look = site.drafts.some((d) => d.path === path)): Promise<Draft> {
  const found = look && !site.local ? await getDraft(site, path) : null;
  if (!found) {
    const { sha, text } = await getPage(site, path);
    return freshDraft(sha, text);
  }
  const uploads = await Promise.all(
    found.images.map(async ({ path: p, sha }) => {
      const blob = await getAsset(site, p, sha);
      return { path: p, base64: await toBase64(blob), url: URL.createObjectURL(blob) };
    }),
  );
  // A page that was deleted in the meantime is a new one again.
  const published = found.base && site.pages.some((p) => p.path === path);
  const draft = { ...(found.base && published ? withText(freshDraft(found.base.sha, found.base.text), found.text) : freshDraft(null, found.text)), uploads };
  return { ...draft, stored: { commit: found.commit, text: draftText(draft, site) } };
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
