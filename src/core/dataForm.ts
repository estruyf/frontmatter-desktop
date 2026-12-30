// The form of a data file as people put it together: a list of fields, made from the JSON
// Schema in the settings and written back to it. The extension reads the same schema; what it
// does not know, such as `format: "image"`, is a text there.

import { type Entry, fits, typeOf } from './data';
import { titleFor } from './infer';
import { addTo, patchAt, setAt } from './jsonc';
import { basename, dirname, extname, isInside, isSafePath, join } from './paths';
import { originOf, plainPath, type Raw, readSettings, workspacePath } from './settings';
import type { DataFile, Schema, SettingsInfo, SiteConfig } from './types';

export const DATA_FILES = 'frontMatter.data.files';
const DATA_FOLDERS = 'frontMatter.data.folders';
const DATA_TYPES = 'frontMatter.data.types';

/** `other`: something in the settings that has no control here. It stays as it is. */
export type DataKind = 'text' | 'long' | 'number' | 'boolean' | 'choice' | 'date' | 'link' | 'image' | 'group' | 'other';

export interface DataField {
  /** Only to tell them apart on the screen. */
  id: string;
  kind: DataKind;
  /** A list of these. */
  many: boolean;
  title: string;
  /** The name in the file. */
  name: string;
  /** Someone chose the name, so it no longer follows the title. */
  named?: boolean;
  description: string;
  required: boolean;
  choices: string[];
  fields: DataField[];
  /** What it was in the settings, for a field that was there already. */
  was?: string;
  from?: Schema;
}

let last = 0;
export const newField = (kind: DataKind, more: Partial<DataField> = {}): DataField => ({ id: `field-${++last}`, kind, many: false, title: '', name: '', description: '', required: false, choices: [], fields: [], ...more });

/** `Reading time` → `readingTime`. */
export const camel = (title: string) =>
  title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z\d]+/g, ' ').trim().split(' ').map((w, i) => (i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join('');

/** `Our team` → `our-team`, for the file and in the settings. */
export const fileNameFor = (title: string) => title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\d]+/g, '-').replace(/^-+|-+$/g, '') || 'data';

export const labelFor = (name: string, schema?: Schema) => schema?.title || titleFor(name);
export const titleOf = (f: DataField) => f.title || (f.name ? titleFor(f.name) : '');

const UNKNOWN = ['$ref', 'anyOf', 'oneOf', 'allOf', 'not', 'if', 'const'];
const FORMATS: Record<string, DataKind> = { date: 'date', uri: 'link', url: 'link', image: 'image' };

function kindOf(s: Schema): DataKind {
  if (UNKNOWN.some((k) => k in s) || (Array.isArray(s.type) && s.type.filter((t) => t !== 'null').length > 1)) {
    return 'other';
  }
  switch (typeOf(s)) {
    case 'object': return 'group';
    case 'boolean': return 'boolean';
    case 'number': case 'integer': return s.enum ? 'choice' : 'number';
    case 'string': return s.enum ? 'choice' : s.multiline ? 'long' : (FORMATS[s.format ?? ''] ?? 'text');
    default: return 'other';
  }
}

/** The fields of an object in the settings. */
export function fieldsOf(schema: Schema | undefined): DataField[] {
  return Object.entries(schema?.properties ?? {}).map(([name, s]) => {
    const list = typeOf(s) === 'array' && !UNKNOWN.some((k) => k in s);
    const inner = list ? s.items : s;
    const kind = !inner || Array.isArray(inner) || typeOf(inner) === 'array' ? 'other' : kindOf(inner);
    return newField(kind, {
      many: list && kind !== 'other',
      name, was: name, named: true, from: s,
      title: s.title ?? '',
      description: s.description ?? '',
      required: !!schema?.required?.includes(name),
      choices: kind === 'choice' ? (inner!.enum ?? []).map(String) : [],
      fields: kind === 'group' ? fieldsOf(inner) : [],
    });
  });
}

const put = (s: Schema, key: keyof Schema, value: unknown) => {
  if (value === undefined) {
    delete s[key];
  } else {
    (s as Record<string, unknown>)[key] = value;
  }
};

/** What is written for a field. What this app does not know about it stays. */
function schemaFor(f: DataField): Schema {
  if (f.kind === 'other') {
    const s = { ...f.from };
    put(s, 'title', f.title || undefined);
    put(s, 'description', f.description || undefined);
    return s;
  }
  const wasList = !!f.from && typeOf(f.from) === 'array';
  const before = wasList ? f.from!.items : f.from;
  const same = !!before && kindOf(before) === f.kind;
  let s: Schema;
  if (f.kind === 'group') {
    s = objectSchema(f.fields, same ? before : undefined);
  } else {
    s = same ? { ...before } : { type: f.kind === 'number' ? 'number' : f.kind === 'boolean' ? 'boolean' : 'string' };
    put(s, 'multiline', f.kind === 'long' || undefined);
    if (!same) {
      put(s, 'format', { date: 'date', link: 'uri', image: 'image' }[f.kind as string]);
    }
    const choices = f.choices.map((c) => c.trim()).filter(Boolean);
    put(s, 'enum', f.kind === 'choice' ? choices.map((c) => before?.enum?.find((x) => String(x) === c) ?? c) : undefined);
  }
  if (f.many) {
    const { title: _title, description: _description, ...items } = s;
    s = { ...(wasList ? f.from : { type: 'array' }), items: wasList ? { ...(before?.title && { title: before.title }), ...(before?.description && { description: before.description }), ...items } : items };
  }
  put(s, 'title', f.title || undefined);
  put(s, 'description', f.description || undefined);
  return s;
}

export function objectSchema(fields: DataField[], before?: Schema): Schema {
  const s: Schema = before ? { ...before } : { type: 'object' };
  const wanted = fields.filter((f) => f.required).map((f) => f.name);
  // Also a name that has no field, as someone wrote it; in the order it had.
  const kept = (before?.required ?? []).filter((n) => wanted.includes(n) || !(n in (before?.properties ?? {})));
  const required = [...kept, ...wanted.filter((n) => !kept.includes(n))];
  put(s, 'required', required.length > 0 || before?.required ? required : undefined);
  // The fields come last, which reads better.
  delete s.properties;
  return { ...s, properties: Object.fromEntries(fields.map((f) => [f.name, schemaFor(f)])) };
}

/** What has to be right before it can be saved. */
export function problemsOf(fields: DataField[], where = ''): string[] {
  const inside = where && ` in “${where}”`;
  const names = fields.map((f) => f.name.trim());
  const twice = [...new Set(names.filter((n, i) => n && names.indexOf(n) !== i))];
  return [
    ...(fields.length === 0 ? [where ? `The group “${where}” has no fields yet.` : 'Add at least one field.'] : []),
    ...(names.some((n) => !n) ? [`Give every field${inside} a name.`] : []),
    ...twice.map((n) => `Two fields${inside} are named “${n}”.`),
    // An object puts names that are a number first, whatever the order here is.
    ...names.filter((n) => /^\d+$/.test(n) || n === '__proto__').map((n) => `“${n}” can’t be the name of a field. Use a word.`),
    ...fields.filter((f) => f.kind === 'choice' && !f.choices.some((c) => c.trim())).map((f) => `“${titleOf(f) || 'A field'}” has nothing to choose from yet.`),
    ...fields.filter((f) => f.kind === 'group').flatMap((f) => problemsOf(f.fields, titleOf(f) || 'New group')),
  ];
}

/** An entry as the changed form has it: a field with another name takes its value along, and
 *  one that became a list, or no longer is one, keeps what was in it. */
export function moveValues(value: unknown, fields: DataField[]): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => moveValues(v, fields));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const names = new Map(fields.filter((f) => f.was !== undefined).map((f) => [f.was!, f]));
  const old = value as Entry;
  return Object.fromEntries(Object.entries(old).flatMap(([key, v]) => {
    const f = names.get(key);
    if (!f) {
      return [[key, v]];
    }
    // Something else already has that name in this entry: neither may be lost.
    const taken = f.name !== key && f.name in old && !(names.has(f.name) && names.get(f.name)!.name !== f.name);
    const next = moveValue(v, f);
    return next === undefined ? [] : [[taken ? key : f.name, next]];
  }));
}

function moveValue(value: unknown, f: DataField): unknown {
  if (value === null || value === undefined || f.kind === 'other') {
    return value;
  }
  const wasList = !!f.from && typeOf(f.from) === 'array';
  if (f.many && !Array.isArray(value)) {
    return value === '' ? [] : [single(value, f)];
  }
  if (!f.many && wasList && Array.isArray(value) && value.length < 2) {
    return value.length === 0 ? undefined : single(value[0], f);
  }
  return Array.isArray(value) ? value.map((v) => single(v, f)) : single(value, f);
}

function single(value: unknown, f: DataField): unknown {
  if (f.kind === 'group') {
    return moveValues(value, f.fields);
  }
  if (f.kind === 'number' && typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return ['text', 'long', 'link', 'date', 'image'].includes(f.kind) && typeof value === 'number' ? String(value) : value;
}

/** Whether something in a value can't be shown in its form. */
export function misfits(value: unknown, schema: Schema | undefined): boolean {
  if (!fits(value, schema)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((v) => misfits(v, schema?.items));
  }
  return !!value && typeof value === 'object' && Object.entries(schema?.properties ?? {}).some(([k, s]) => misfits((value as Entry)[k], s));
}

/** Without a schema, what is in the file tells what the fields are: those of all entries together. */
export function guessSchema(value: unknown, more: unknown[] = []): Schema {
  const all = [value, ...more].filter((v) => v !== undefined && v !== null);
  const first = all[0];
  if (Array.isArray(first)) {
    const items = all.flatMap((v) => (Array.isArray(v) ? (v as unknown[]) : []));
    return { type: 'array', items: guessSchema(items[0], items.slice(1)) };
  }
  if (first && typeof first === 'object') {
    const objects = all.filter((v): v is Entry => typeof v === 'object' && !Array.isArray(v));
    const names = [...new Set(objects.flatMap((o) => Object.keys(o)))];
    return { type: 'object', properties: Object.fromEntries(names.map((k) => [k, guessSchema(undefined, objects.map((o) => o[k]))])) };
  }
  if (typeof first === 'number' || typeof first === 'boolean') {
    return { type: typeof first };
  }
  const texts = all.filter((v): v is string => typeof v === 'string' && v !== '');
  const every = (test: RegExp) => texts.length > 0 && texts.every((t) => test.test(t));
  if (every(/^\d{4}-\d{2}-\d{2}$/)) {
    return { type: 'string', format: 'date' };
  }
  if (every(/^[^\s]+\.(png|jpe?g|gif|webp|avif|svg)$/i)) {
    return { type: 'string', format: 'image' };
  }
  if (every(/^https?:\/\/\S+$/i)) {
    return { type: 'string', format: 'uri' };
  }
  return { type: 'string', ...(texts.some((t) => t.length > 80 || t.includes('\n')) && { multiline: true }) };
}

const f = (kind: DataKind, title: string, more: Partial<DataField> = {}) => newField(kind, { title, name: camel(title), ...more });
export interface DataStart {
  title: string;
  hint: string;
  single?: boolean;
  fields: () => DataField[];
}
/** Something to begin with. The fields are made anew each time. */
export const STARTS: DataStart[] = [
  { title: 'Menu', hint: 'The links at the top or bottom of your site.', fields: () => [f('text', 'Title', { required: true }), f('text', 'Link', { required: true }), f('group', 'Submenu', { many: true, fields: [f('text', 'Title'), f('text', 'Link')] })] },
  { title: 'People', hint: 'A team, authors or guests.', fields: () => [f('text', 'Name', { required: true }), f('text', 'Role'), f('image', 'Photo'), f('long', 'About'), f('group', 'Links', { many: true, fields: [f('text', 'Title'), f('link', 'Link')] })] },
  { title: 'Events', hint: 'Talks, meetups or a program.', fields: () => [f('text', 'Title', { required: true }), f('long', 'Description'), f('date', 'Start date'), f('date', 'End date'), f('text', 'Location'), f('group', 'Event', { fields: [f('text', 'Name'), f('link', 'Link')] })] },
  { title: 'Projects', hint: 'Work to show, products or links.', fields: () => [f('text', 'Title', { required: true }), f('long', 'Description'), f('link', 'Link'), f('image', 'Image'), f('text', 'Labels', { many: true })] },
  { title: 'Questions', hint: 'Questions with their answers.', fields: () => [f('text', 'Question', { required: true }), f('long', 'Answer')] },
  { title: 'Contact details', hint: 'One set of texts, not a list.', single: true, fields: () => [f('text', 'Name'), f('text', 'Email'), f('long', 'Address'), f('group', 'Social media', { many: true, fields: [f('text', 'Title'), f('link', 'Link')] })] },
];

/** Fields that can say in the list which entry it is. */
export const labelFields = (fields: DataField[]) => fields.filter((x) => !x.many && x.name && ['text', 'long', 'choice', 'date', 'link', 'number'].includes(x.kind));
/** What is chosen, or else the first text. Follows a field that gets another name. */
export function labelField(fields: DataField[], chosen: string | undefined): string | undefined {
  const field = fields.find((x) => x.id === chosen) ?? (chosen?.startsWith('field-') ? undefined : fields.find((x) => x.was === chosen && chosen));
  return field?.name || (chosen?.includes('.') ? chosen : undefined) || labelFields(fields)[0]?.name;
}

/** Where the site keeps its data: next to what is there, or where its generator looks. */
export function dataFolder(info: Pick<SettingsInfo, 'framework' | 'directories' | 'path'>, config: Pick<SiteConfig, 'dataFiles'>): string {
  const used = config.dataFiles.map((d) => dirname(d.file));
  const there = used.sort((a, b) => used.filter((x) => x === b).length - used.filter((x) => x === a).length)[0];
  if (there !== undefined) {
    return there;
  }
  const id = info.framework?.id ?? '';
  const root = info.framework?.folder || dirname(info.path);
  const usual = join(root, ['astro', 'next', 'gatsby'].includes(id) ? 'src/data' : ['jekyll', '11ty'].includes(id) ? '_data' : id === 'hexo' ? 'source/_data' : 'data')!;
  return [usual, ...['src/data', 'data', '_data'].map((d) => join(root, d)!)].find((d) => info.directories.includes(d)) ?? usual;
}

/** Files that look like the site's data, for who has some already. */
export const looksLikeData = (path: string) =>
  isSafePath(path) && ['json', 'yaml', 'yml'].includes(extname(path)) && dirname(path).split('/').some((s) => s === 'data' || s === '_data') && !/(^|\/)\.frontmatter\/(config|database)\//.test(path);

/** Why a new file can't have this path, or null. */
export function refusePath(path: string, root: string): string | null {
  if (!isSafePath(path) || !isInside(root, path) || path.split('/').some((s) => s.startsWith('.') && s !== '.frontmatter')) {
    return 'The file can’t be there. Choose a folder of the site.';
  }
  if (!/^[^/]+\.(json|ya?ml)$/i.test(basename(path))) {
    return 'The name of the file has to end with .json or .yml.';
  }
  return /^(package|package-lock|tsconfig|jsconfig|frontmatter|composer|vercel|netlify)\b.*\.json$/i.test(basename(path)) ? 'That file is for something else. Choose another name.' : null;
}

export interface SettingsSource {
  path: string;
  text: string;
  raw: Raw;
  /** One item in a file of its own, under `.frontmatter/config`. */
  split?: boolean;
}
export interface DataPlace {
  source: SettingsSource;
  /** Where the title and the label are. */
  item: Array<string | number>;
  /** Where the schema is, which can be shared. */
  schema: { source: SettingsSource; path: Array<string | number> };
  shared?: 'folder' | 'type';
  /** The data files with this form. */
  files: DataFile[];
}

const items = (raw: Raw, key: string): Raw[] => (Array.isArray(raw[key]) ? (raw[key] as Raw[]).map((i) => i ?? {}) : []);

/** Where in the settings a data file is described; null when that can't be changed from here. */
export function placeOfData(sources: SettingsSource[], file: DataFile, config: SiteConfig, root: string): DataPlace | null {
  const find = (key: string, folder: string, test: (item: Raw) => boolean) => {
    // As the settings are put together: the main file first, then the last one that it extends.
    const [main, ...extended] = sources.filter((s) => !s.split);
    for (const source of [main, ...extended.reverse()]) {
      const at = items(source.raw, key).findIndex(test);
      if (at >= 0) {
        return { source, path: [key, at] as Array<string | number>, raw: items(source.raw, key)[at] };
      }
    }
    const source = sources.find((s) => s.split && dirname(s.path).toLowerCase().includes(`/config/data/${folder}`) && test(s.raw));
    return source && { source, path: [] as Array<string | number>, raw: source.raw };
  };
  const at = (p: unknown) => join(root, plainPath(p));
  const own = find(DATA_FILES, 'files', (i) => at(i.file) === file.file);
  const folder = own ? undefined : find(DATA_FOLDERS, 'folders', (i) => at(i.path) === dirname(file.file));
  const item = own ?? folder;
  if (!item) {
    return null;
  }
  const kind = item.raw.schema ? undefined : item.raw.type;
  const type = kind ? find(DATA_TYPES, 'types', (i) => i.id === kind) : undefined;
  if (kind && !type && config.dataFiles.find((d) => d.file === file.file)?.schema) {
    return null;
  }
  const holds = type ?? item;
  // Everything the same form is for, so that no file keeps the old names.
  const uses = (key: string) => sources.flatMap((s) => (s.split ? [s.raw] : items(s.raw, key))).filter((i) => type && i.type === kind && !i.schema);
  const files = type
    ? config.dataFiles.filter((d) => uses(DATA_FILES).some((i) => i.file && at(i.file) === d.file) || uses(DATA_FOLDERS).some((i) => i.path && at(i.path) === dirname(d.file) && d.id === d.file))
    : folder ? config.dataFiles.filter((d) => dirname(d.file) === dirname(file.file) && d.id === d.file) : [file];
  return { source: item.source, item: item.path, schema: { source: holds.source, path: [...holds.path, 'schema'] }, shared: type ? 'type' : folder ? 'folder' : undefined, files };
}

export const sourcesOf = (info: SettingsInfo): SettingsSource[] =>
  [{ path: info.path, text: info.text || '{}\n', split: false }, ...(info.others ?? []).map((o) => ({ path: o.path, text: o.text, split: o.kind === 'split' }))].map((s) => ({ ...s, raw: readSettings(s.text) ?? {} }));

export interface DataForm {
  title: string;
  single: boolean;
  fields: DataField[];
  /** The id of a field, or what the settings have. */
  label?: string;
}

/** The settings with one more data file. */
export function addDataFile(info: SettingsInfo, form: DataForm, file: string): { path: string; text: string } {
  const sources = sourcesOf(info).filter((s) => !s.split);
  const { path, text, raw } = originOf(sources, DATA_FILES) ?? sources[0];
  const root = dirname(info.path);
  const ids = sources.flatMap((s) => items(s.raw, DATA_FILES).map((i) => String(i.id)));
  const base = fileNameFor(form.title);
  let id = base;
  for (let n = 2; ids.includes(id); n++) {
    id = `${base}-${n}`;
  }
  const label = form.single ? undefined : labelField(form.fields, form.label);
  const item = {
    id, title: form.title.trim(), file: workspacePath(root ? file.slice(root.length + 1) : file), fileType: extname(file) === 'json' ? 'json' : 'yaml',
    ...(label && { labelField: label }), ...(form.single && { singleEntry: true }), schema: objectSchema(form.fields),
  };
  return { path, text: Array.isArray(raw[DATA_FILES]) ? addTo(text, [DATA_FILES], item) : setAt(text, [DATA_FILES], [item]) };
}

/** The settings files that change with the form of a data file, with their new text. */
export function changeDataFile(place: DataPlace, form: DataForm, before: Schema | undefined): Array<{ path: string; text: string; sha?: string }> {
  const label = labelField(form.fields, form.label);
  let own = place.source.text;
  if (place.shared !== 'folder' && form.title.trim() && readAt(place.source.raw, [...place.item, 'title']) !== form.title.trim()) {
    own = setAt(own, [...place.item, 'title'], form.title.trim());
  }
  if (!form.single && label !== readAt(place.source.raw, [...place.item, 'labelField'])) {
    own = setAt(own, [...place.item, 'labelField'], label);
  }
  const together = place.schema.source.path === place.source.path;
  const old = readAt(place.schema.source.raw, place.schema.path) as Schema | undefined;
  const next = patchAt(together ? own : place.schema.source.text, place.schema.path, old, objectSchema(form.fields, old ?? (before && { type: 'object' })));
  return [
    ...(together ? [{ path: place.source.path, text: next }] : [{ path: place.source.path, text: own }, { path: place.schema.source.path, text: next }]),
  ].filter((s) => s.text !== (s.path === place.source.path ? place.source.text : place.schema.source.text));
}

/** The settings without this data file. The file itself stays. */
export const forgetDataFile = (place: DataPlace): string => setAt(place.source.text, place.item, undefined);

const readAt = (raw: unknown, path: Array<string | number>): unknown => path.reduce<unknown>((v, k) => (v as Record<string | number, unknown> | undefined)?.[k], raw);
