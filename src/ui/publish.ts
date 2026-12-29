// Publishing pages: what is written, and what happens when someone else was first. Shared by
// the editor, for one page, and the button in the header, for several in one commit.

import { formatDate } from '../core/dates';
import { contentTypeFor } from '../core/fields';
import { parseFile, sameValue, updateFile } from '../core/frontmatter';
import { basename } from '../core/paths';
import { rebase } from '../core/rebase';
import type { FileChange, FrontMatterData, Site } from '../core/types';
import { editPage, type PageEdit } from '../core/terms';
import { type ApiError, getPage, removeDraft, saveAll, saveFiles } from './api';
import { asChanges, baseOf, brokenIn, type Draft, freshDraft, openPage, type Saved } from './site';
import type { Upload } from './images';

/** The fields as they are now, edits included. */
export function dataOf(d: Draft): FrontMatterData {
  return Object.fromEntries(Object.entries({ ...parseFile(baseOf(d)).data, ...d.changes }).filter(([, v]) => v !== undefined));
}

/** The files a save writes: the page and the new images it uses. */
export function filesFor(site: Site, path: string, d: Draft, publishing: boolean): { text: string; files: FileChange[]; used: Upload[] } {
  const { config } = site;
  const broken = brokenIn(d);
  if (broken) {
    throw new Error(`Line ${broken.line} has to be put right before this page can be saved: ${broken.text}.`);
  }
  const changes = { ...d.changes };
  const parsed = parseFile(baseOf(d));
  if (config.autoUpdateDate && publishing && parsed.editable) {
    const modified = contentTypeFor(dataOf(d), path, config).fields.find((f) => f.type === 'datetime' && f.isModifiedDate);
    if (modified) {
      changes[modified.name] = formatDate(new Date(), parsed.data[modified.name], { format: modified.dateFormat || config.dateFormat, timezone: config.timezone });
    }
  }
  const text = updateFile(baseOf(d), changes, d.body, config);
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
  const theirs = await getPage(site, path).catch((e: ApiError) => {
    if (e.status === 404) {
      return null;
    }
    throw e;
  });
  if (!theirs) {
    // It was deleted elsewhere. What was written here is worth more: it is saved as a new file.
    return { theirs: { sha: '', text: '' }, clashes: [], draft: { ...d, sha: null } };
  }
  const mine = asChanges(d);
  const { body, clashes } = rebase(d.original, theirs.text, mine.changes, d.body);
  if (mine.raw !== undefined) {
    // Front matter whose fields can't be told apart: one of the two has to be chosen.
    return { theirs, clashes: clashes.includes(null) ? clashes : [...clashes, null], draft: d };
  }
  return { theirs, clashes, draft: { ...mine, sha: theirs.sha, original: theirs.text, body } };
}

/** The page after a save: what was written while it ran is kept, as the next change.
 *  `sent` is what was saved, `text` how the file is now, `mine` that without what others did. */
export function afterSave(sent: Draft, now: Draft, sha: string, text: string, mine: string | null): Draft {
  const merged = mine !== null;
  if (now.raw !== sent.raw) {
    if (!merged) {
      return { ...now, sha, original: text, raw: baseOf(now), stored: undefined, uploads: now.uploads.filter((u) => !sent.uploads.includes(u) || !text.includes(basename(u.path))) };
    }
    [sent, now] = [asChanges(sent), asChanges(now)];
    if (sent.raw !== undefined || now.raw !== undefined) {
      return now;
    }
  }
  if (now.body === sent.body && now.changes === sent.changes && now.uploads === sent.uploads) {
    return freshDraft(sha, text, now.revision + (merged ? 1 : 0));
  }
  const saved = parseFile(mine ?? text).data;
  const changes: FrontMatterData = {};
  for (const name of new Set([...Object.keys(now.changes), ...Object.keys(sent.changes)])) {
    // A field that was put back is no longer in the list, and is a change all the same.
    const value = name in now.changes ? now.changes[name] : parseFile(baseOf(now)).data[name];
    const typed = !sameValue(value, name in sent.changes ? sent.changes[name] : parseFile(baseOf(sent)).data[name]);
    if (typed && !sameValue(value, saved[name])) {
      changes[name] = value;
    }
  }
  const { body, clashes } = rebase(mine ?? text, text, changes, now.body);
  // Both changed the same: left as it was, so that the next save asks.
  return clashes.length > 0 ? now : { ...freshDraft(sha, text, now.revision + (merged ? 1 : 0)), changes, body, uploads: now.uploads.filter((u) => !sent.uploads.includes(u) || !text.includes(basename(u.path))) };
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

/** Make the same change in several pages. One that can't be changed is told, and the others go on. */
export async function changePages(site: Site, paths: string[], edit: PageEdit, message: string, onSaved: Saved): Promise<{ changed: number; failed: Array<{ path: string; why: string }> }> {
  const files: FileChange[] = [];
  const failed: Array<{ path: string; why: string }> = [];
  const queue = [...paths];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      try {
        const { sha, text } = await getPage(site, path);
        const next = editPage(text, path, edit, site.config);
        if (next !== null) {
          files.push({ path, baseSha: sha, content: next });
        }
      } catch (e) {
        failed.push({ path, why: (e as Error).message });
      }
    }
  }));
  await saveAll(site, files, message, onSaved);
  return { changed: files.length, failed };
}
