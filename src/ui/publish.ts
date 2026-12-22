// Publishing pages: what is written, and what happens when someone else was first. Shared by
// the editor, for one page, and the button in the header, for several in one commit.

import { formatDate } from '../core/dates';
import { contentTypeFor } from '../core/fields';
import { parseFile, updateFile } from '../core/frontmatter';
import { basename } from '../core/paths';
import { rebase } from '../core/rebase';
import type { FileChange, FrontMatterData, Site } from '../core/types';
import { type ApiError, getPage, removeDraft, saveFiles } from './api';
import { type Draft, openPage } from './site';
import type { Upload } from './images';

/** The fields as they are now, edits included. */
export function dataOf(d: Draft): FrontMatterData {
  return Object.fromEntries(Object.entries({ ...parseFile(d.original).data, ...d.changes }).filter(([, v]) => v !== undefined));
}

/** The files a save writes: the page and the new images it uses. */
export function filesFor(site: Site, path: string, d: Draft, publishing: boolean): { text: string; files: FileChange[]; used: Upload[] } {
  const { config } = site;
  const changes = { ...d.changes };
  const parsed = parseFile(d.original);
  if (config.autoUpdateDate && publishing && parsed.editable) {
    const modified = contentTypeFor(dataOf(d), path, config).fields.find((f) => f.type === 'datetime' && f.isModifiedDate);
    if (modified) {
      changes[modified.name] = formatDate(new Date(), parsed.data[modified.name], { format: modified.dateFormat || config.dateFormat, timezone: config.timezone });
    }
  }
  const text = updateFile(d.original, changes, d.body, config);
  // An image that was added and then removed from the text again isn't committed.
  const used = d.uploads.filter((u) => text.includes(basename(u.path)));
  return { text, used, files: [{ path, baseSha: d.sha, content: text }, ...used.map((u) => ({ path: u.path, baseSha: null, base64: u.base64 }))] };
}

export const NAME_TAKEN = 'A file with this name was added on GitHub in the meantime. Make a new page with another title, and copy your text over.';

export interface Combined {
  draft: Draft;
  theirs: { sha: string; text: string };
  /** What both changed: field names, and null for the text. */
  clashes: Array<string | null>;
}

/** Put the edits on top of the version someone else published. */
export async function combine(site: Site, path: string, d: Draft): Promise<Combined> {
  const theirs = await getPage(site, path);
  const { body, clashes } = rebase(d.original, theirs.text, d.changes, d.body);
  return { theirs, clashes, draft: { ...d, sha: theirs.sha, original: theirs.text, body } };
}

/** Remove the draft of a page that was just published or deleted. That already succeeded,
 *  so a problem here is only mentioned. */
export async function dropDraft(site: Site, path: string, commit: string): Promise<string | null> {
  try {
    await removeDraft(site, path, commit);
    return null;
  } catch (e) {
    return (e as ApiError).draft ? 'Someone else saved a newer draft, which is still there.' : `The draft could not be removed: ${(e as Error).message}`;
  }
}

/** Pages that have to be looked at first, with the reason. Nothing was published. */
export class NotPublished extends Error {
  constructor(readonly pages: Record<string, string>) {
    super('Nothing is published yet.');
  }
}

export interface Published {
  files: FileChange[];
  shas: Record<string, string>;
  pages: Array<{ path: string; text: string; merged: boolean; stored?: string }>;
  warning?: string;
}

/** Publish several pages in one commit: all of them, or none. A page without a draft in this
 *  tab is one that was saved as a draft on GitHub, and is opened first. */
export async function publishAll(site: Site, pages: Array<{ path: string; draft?: Draft }>, note: string): Promise<Published> {
  const open = new Map(await Promise.all(pages.map(async ({ path, draft }) => [path, draft ?? (await openPage(site, path, true))] as const)));
  const merged = new Set<string>();
  for (;;) {
    const problems: Record<string, string> = {};
    const written = [...open].flatMap(([path, d]) => {
      try {
        return [{ path, d, ...filesFor(site, path, d, true) }];
      } catch (e) {
        problems[path] = (e as Error).message;
        return [];
      }
    });
    // Two new pages can use the same new image name; only one of them can have it.
    const files = written.flatMap((w) => w.files);
    const owner = new Map<string, string>();
    for (const w of written) {
      for (const f of w.files) {
        const other = owner.get(f.path);
        if (other && files.some((x) => x.path === f.path && x.base64 !== f.base64)) {
          problems[w.path] = `It has a new image with the same name as one in another page: ${basename(f.path)}. Publish that page first, then add the image here again.`;
        }
        owner.set(f.path, w.path);
      }
    }
    if (Object.keys(problems).length > 0) {
      throw new NotPublished(problems);
    }
    const unique = [...new Map(files.map((f) => [f.path, f])).values()];
    if (unique.length > 50) {
      throw new Error(`These are ${unique.length} files with the images, and 50 can go in one time. Choose fewer pages.`);
    }
    try {
      const { shas, warning } = await saveFiles(site, unique, note);
      return { files: unique, shas, warning, pages: written.map(({ path, text, d }) => ({ path, text, merged: merged.has(path), stored: d.stored?.commit })) };
    } catch (e) {
      const { status, conflicts } = e as ApiError;
      const moved = status === 409 ? conflicts.filter((p) => open.has(p) && !merged.has(p)) : [];
      if (moved.length === 0) {
        throw e;
      }
      for (const path of moved) {
        const d = open.get(path)!;
        if (d.sha === null) {
          problems[path] = NAME_TAKEN;
          continue;
        }
        const next = await combine(site, path, d);
        if (next.clashes.length > 0) {
          const { fields } = contentTypeFor(dataOf(d), path, site.config);
          problems[path] = `Someone else also changed ${next.clashes.map((c) => (c === null ? 'the text' : `“${fields.find((f) => f.name === c)?.title || c}”`)).join(' and ')}. Open this page and publish it there, to choose which version to keep.`;
        }
        open.set(path, next.draft);
        merged.add(path);
      }
      if (Object.keys(problems).length > 0) {
        throw new NotPublished(problems);
      }
    }
  }
}
