// A kind of the site's own next to tags and categories, such as “Series”: the list of names,
// and the field of the pages it is filled in with.

import { camel, type SettingsSource } from './dataForm';
import { addTo } from './jsonc';
import { originOf, ownTypes, TYPES } from './settings';

const TAXONOMIES = 'frontMatter.taxonomy.customTaxonomy';

/** What was typed, one on each line or with commas. */
export const namesOf = (typed: string) => [...new Set(typed.split(/[\n,]/).map((n) => n.trim()).filter(Boolean))];

export interface TaxonomyType {
  name: string;
  /** It has a field with this name already, for something else. */
  taken: boolean;
}
const fieldName = (title: string) => camel(title) || title.trim();

/** The page types that can get a field for it. */
export const typesFor = (sources: SettingsSource[], title: string): TaxonomyType[] =>
  placesOf(sources).map(({ name, fields }) => ({ name, taken: fields.some((f) => f?.name === fieldName(title)) }));

/** Each page type once, in the file that counts: the main one, then the last one it extends. */
export function placesOf(sources: SettingsSource[]) {
  const [main, ...extended] = sources.filter((s) => !s.split);
  const all = [
    ...[main, ...extended.reverse()].flatMap((s) => ownTypes(s.raw).map((t, i) => ({ path: s.path, at: [TYPES, i] as Array<string | number>, name: t?.name, fields: t?.fields ?? [] }))),
    ...sources.filter((s) => s.split && /\/config\/taxonomy\/contenttypes\//i.test(s.path)).map((s) => ({ path: s.path, at: [] as Array<string | number>, name: s.raw.name as string, fields: (s.raw.fields ?? []) as Array<{ name?: string }> })),
  ].filter((t) => t.name);
  return all.filter((t, i) => all.findIndex((x) => x.name === t.name) === i);
}

export function problemOfTaxonomy(title: string, taken: string[]): string | null {
  const id = title.trim();
  if (!id) {
    return 'Give it a name.';
  }
  return ['tags', 'categories', ...taken].some((t) => t.toLowerCase() === id.toLowerCase()) ? `There already is a “${id}”.` : null;
}

/** The settings files that change, with their new text. */
export function addTaxonomy(sources: SettingsSource[], title: string, options: string[], types: string[]): Array<{ path: string; text: string }> {
  const id = title.trim();
  const texts = new Map(sources.map((s) => [s.path, s.text]));
  const files = sources.filter((s) => !s.split);
  const home = (originOf(files, TAXONOMIES) ?? files[0]).path;
  texts.set(home, addTo(texts.get(home)!, [TAXONOMIES], { id, options }));
  for (const { path, at, name, fields } of placesOf(sources)) {
    if (types.includes(name) && !fields.some((f) => f?.name === fieldName(title))) {
      texts.set(path, addTo(texts.get(path)!, [...at, 'fields'], { title: id, name: fieldName(title), type: 'taxonomy', taxonomyId: id }));
    }
  }
  return sources.filter((s) => texts.get(s.path) !== s.text).map((s) => ({ path: s.path, text: texts.get(s.path)! }));
}
