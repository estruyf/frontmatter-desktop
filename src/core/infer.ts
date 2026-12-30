// Content types made from what is already there: the fields of existing pages, or Astro's
// collections (see astro.ts).

import { parseFile } from './frontmatter';
import type { Field, FieldType } from './types';

const IMAGE_NAME = /(image|cover|thumbnail|banner|hero|avatar|logo|photo|preview)$/i;
export const isImageName = (name: string) => IMAGE_NAME.test(name);

/** `pubDate` → `Pub date`. */
export function titleFor(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const PUBLISHED = ['published', 'publishdate', 'publisheddate', 'publishedat', 'publishedon', 'pubdate', 'date'];
const MODIFIED = ['modified', 'updated', 'lastmod', 'lastmodified', 'moddate', 'modifieddate', 'updateddate', 'updatedat', 'lastupdated'];
const plain = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

/** Point out the dates and the image that have a meaning of their own. */
export function markRoles(fields: Field[]): Field[] {
  const next = fields.map((f) => ({ ...f }));
  const dates = next.filter((f) => f.type === 'datetime');
  const pick = (names: string[]) => names.map((n) => dates.find((f) => plain(f.name) === n)).find((f) => f);
  const published = pick(PUBLISHED);
  if (published) {
    published.isPublishDate = true;
    published.default ??= '{{now}}';
  }
  const modified = pick(MODIFIED);
  if (modified) {
    modified.isModifiedDate = true;
  }
  const image = next.find((f) => f.type === 'image');
  if (image) {
    image.isPreviewImage = true;
  }
  return next;
}

/** `draft`, `tags` and `categories` have their own kinds of field. */
export const listType = (name: string): FieldType => (name === 'tags' || name === 'categories' ? name : 'list');
export const text = (name: string, long = false): Partial<Field> =>
  isImageName(name) ? { type: 'image' } : long || /(description|summary|excerpt)$/i.test(name) ? { type: 'string' } : { type: 'string', single: true };

/** The fields pages use, in the order they usually have. */
export function fieldsFromPages(heads: string[]): Field[] {
  const pages = heads.map((h) => parseFile(h).data).filter((d) => Object.keys(d).length > 0);
  return markRoles(fieldsFromData(pages, 0));
}

function fieldsFromData(pages: Array<Record<string, unknown>>, depth: number): Field[] {
  const seen = new Map<string, { values: unknown[]; place: number }>();
  for (const page of pages) {
    Object.entries(page).forEach(([name, value], i) => {
      const entry = seen.get(name) ?? { values: [], place: 0 };
      entry.values.push(value);
      entry.place += i;
      seen.set(name, entry);
    });
  }
  return [...seen]
    .filter(([name, { values }]) => name !== 'fmContentType' && values.length >= pages.length * 0.05)
    .sort(([, a], [, b]) => a.place / a.values.length - b.place / b.values.length)
    .flatMap(([name, { values }]): Field[] => {
      const known = values.filter((v) => v !== null && v !== undefined && v !== '');
      const kind = fieldFor(name, known, depth);
      return kind ? [{ title: titleFor(name), name, ...kind, ...(name === 'title' && depth === 0 ? { required: true } : {}) }] : [];
    });
}

export const isDate = (v: unknown) => v instanceof Date || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}.*)?$/.test(v));

function fieldFor(name: string, values: unknown[], depth: number): (Partial<Field> & { type: FieldType }) | null {
  const all = (test: (v: unknown) => boolean) => values.length > 0 && values.every(test);
  if (all((v) => typeof v === 'boolean')) {
    return { type: name === 'draft' && depth === 0 ? 'draft' : 'boolean' };
  }
  if (all((v) => typeof v === 'number')) {
    return { type: 'number', ...(values.some((v) => !Number.isInteger(v)) ? { numberOptions: { isDecimal: true } } : {}) };
  }
  if (all(isDate) || (values.length === 0 && [...PUBLISHED, ...MODIFIED].includes(plain(name)))) {
    return { type: 'datetime' };
  }
  if (all(Array.isArray)) {
    const items = (values as unknown[][]).flat();
    // Blocks say themselves which kind they are, and those are made in another place.
    const groups = items.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !('fieldGroup' in v));
    if (items.length > 0 && groups.length === items.length) {
      const fields = depth < 3 ? fieldsFromData(groups, depth + 1) : [];
      return fields.length > 0 ? { type: 'block', fields } : null;
    }
    return items.every((v) => typeof v === 'string' || typeof v === 'number') ? { type: listType(name) } : null;
  }
  if (all((v) => typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date))) {
    const fields = depth < 3 ? fieldsFromData(values as Array<Record<string, unknown>>, depth + 1) : [];
    return fields.length > 0 ? { type: 'fields', fields } : null;
  }
  if (name === 'tags' || name === 'categories') {
    return { type: name };
  }
  // Something mixed is left alone: an editor for the wrong kind could damage it.
  if (values.some((v) => typeof v === 'object')) {
    return null;
  }
  const strings = values.map(String);
  const image = strings.length > 0 && strings.every((v) => /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(v));
  return image ? { type: 'image' } : ({ type: 'string', ...text(name, strings.some((v) => v.length > 100 || v.includes('\n'))) } as Partial<Field> & { type: FieldType });
}

/** Fields that are in `wanted` and not in `current`. */
export const missingFields = (current: Field[], wanted: Field[]) => wanted.filter((w) => !current.some((c) => c.name === w.name));
