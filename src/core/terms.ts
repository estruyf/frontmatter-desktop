// Tags, categories and the site's own lists: changing them in pages, and in the lists.

import { fromInput } from './dates';
import { asList, contentTypeFor, dateFieldOf } from './fields';
import { parseFile, sameValue, updateFile } from './frontmatter';
import type { ContentType, FrontMatterData, SiteConfig } from './types';

/** `tags`, `categories`, or the id of a taxonomy of the site's own. */
export type Kind = string;

/** The fields of a content type that hold these. */
export function termFields(kind: Kind, type: ContentType): string[] {
  const own = kind === 'tags' || kind === 'categories';
  const names = type.fields.filter((f) => (own ? f.type === kind : f.type === 'taxonomy' && f.taxonomyId === kind)).map((f) => f.name);
  return names.length > 0 || !own ? names : [kind];
}

/** Replace names by another one, or take them out. The new one comes where the first was. */
export function swapTerms(list: string[], from: string[], to: string | null): string[] {
  const at = list.findIndex((t) => from.includes(t));
  if (at < 0) {
    return list;
  }
  const next = list.flatMap((t, i) => (i === at && to !== null ? [to] : from.includes(t) ? [] : [t]));
  return [...new Set(next)];
}

export type PageEdit =
  | { swap: { kind: Kind; from: string[]; to: string | null } }
  | { add?: Array<{ kind: Kind; name: string }>; remove?: Array<{ kind: Kind; name: string }>; draft?: boolean | string; /** The day it is planned on, as `yyyy-MM-dd`. */ day?: string };

/** The file after the edit, or null when nothing changes. Throws when its fields can't be edited. */
export function editPage(text: string, path: string, edit: PageEdit, config: SiteConfig): string | null {
  const { data, editable, problem, body } = parseFile(text);
  const type = contentTypeFor(data, path, config);
  const next: FrontMatterData = {};
  const change = (kind: Kind, to: (list: string[]) => string[], fields = termFields(kind, type)) => {
    for (const name of fields) {
      const before = name in next ? next[name] : data[name];
      const list = asList(before);
      const after = to(list);
      if (!sameValue(list, after)) {
        // A site that writes one name, or names with commas, keeps doing so.
        next[name] = typeof before === 'string' && !config.commaSeparatedFields.includes(name) ? after.join(', ') : after;
      }
    }
  };
  if ('swap' in edit) {
    const { kind, from, to } = edit.swap;
    change(kind, (list) => swapTerms(list, from, to));
  } else {
    edit.remove?.forEach(({ kind, name }) => change(kind, (list) => list.filter((t) => t !== name)));
    // A page has one place where a new one goes: the first field for it.
    edit.add?.forEach(({ kind, name }) => change(kind, (list) => (list.includes(name) ? list : [...list, name]), termFields(kind, type).slice(0, 1)));
    if (edit.day) {
      const field = dateFieldOf(type);
      const name = field?.name ?? 'date';
      next[name] = fromInput(edit.day, data[name], { format: field?.dateFormat ?? config.dateFormat, timezone: config.timezone });
    }
    if (edit.draft !== undefined) {
      const { name, invert } = config.draftField;
      const value = typeof edit.draft === 'string' ? edit.draft : invert ? !edit.draft : edit.draft;
      // Without the field, a page is what the site makes of that; only a difference is written.
      if (!sameValue(data[name], value) && !(data[name] === undefined && edit.draft === false)) {
        next[name] = value;
      }
    }
  }
  if (Object.keys(next).length === 0) {
    return null;
  }
  if (!editable) {
    throw new Error(problem ?? 'The fields of this page can’t be changed here.');
  }
  return updateFile(text, next, body, config);
}
