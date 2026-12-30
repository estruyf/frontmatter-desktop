// What a save changes in the settings, in the words of the forms instead of the lines of the file.

import { nameOfSetting } from './settingNames';
import { FIELD_GROUPS, FOLDERS, MEDIA_TYPES, plainPath, type Raw, SCRIPTS, SNIPPETS, TYPES } from './settings';

type Item = Record<string, unknown>;
const isItem = (v: unknown): v is Item => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const q = (name: unknown) => `“${String(name)}”`;
const all = new Intl.ListFormat('en');
const listed = (names: string[]) => (names.length <= 6 ? all.format(names) : all.format([...names.slice(0, 5), `${names.length - 5} more`]));

/** The lists in the settings, by what one of them is called and how it is known. */
const LISTS: Record<string, { one: string; many: string; name: (item: Item) => string; key: (item: Item) => string }> = {
  [TYPES]: { one: 'page type', many: 'page types', name: (i) => String(i.name || 'without a name'), key: (i) => String(i.name ?? '') },
  [FOLDERS]: { one: 'folder', many: 'folders', name: (i) => String(i.title || plainPath(i.path) || 'without a name'), key: (i) => plainPath(i.path) },
  [FIELD_GROUPS]: { one: 'block', many: 'blocks', name: (i) => String(i.title || i.id || 'without a name'), key: (i) => String(i.id ?? '') },
  [SCRIPTS]: { one: 'script', many: 'scripts', name: (i) => String(i.title || i.script || 'without a name'), key: (i) => String(i.id || i.title || i.script || '') },
  [MEDIA_TYPES]: { one: 'set of image details', many: 'sets of image details', name: (i) => String(i.name || 'without a name'), key: (i) => String(i.name ?? '') },
  'frontMatter.data.files': { one: 'data file', many: 'data files', name: (i) => String(i.title || i.id || 'without a name'), key: (i) => String(i.id ?? '') },
  'frontMatter.data.folders': { one: 'folder with data', many: 'folders with data', name: (i) => String(i.title || i.id || 'without a name'), key: (i) => String(i.id ?? '') },
};
const FIELD = { one: 'field', many: 'fields', name: (i: Item) => String(i.title || i.name || 'without a name'), key: (i: Item) => String(i.name ?? '') };

/** What the parts of an item are called. */
const PARTS: Record<string, string> = {
  name: 'name', title: 'title', description: 'explanation', type: 'type', default: 'what it starts with', required: 'required', hidden: 'hidden in the form', when: 'when it is shown', choices: 'choices', multiple: 'more than one',
  single: 'one line', wysiwyg: 'formatting', format: 'kind of text', freeform: 'something else than the choices', searchable: 'searching the choices', numberOptions: 'which numbers', imageSize: 'size of the picture', validation: 'rule for the text', taxonomyId: 'taxonomy', taxonomyLimit: 'how many at most', isPublishDate: 'publishing date', isModifiedDate: 'date of the last change',
  isPreviewImage: 'picture of the page', fieldGroup: 'kinds of blocks', contentTypeName: 'which pages', contentTypeValue: 'what is kept of the page', sameContentLocale: 'same language', dataFileId: 'data file', dataFileKey: 'value from the data', dataFileValue: 'text from the data', dataFileAdditionalFields: 'more from the data', dataType: 'form of its records', editable: 'typing it yourself', encodeEmoji: 'emoji as codes', dateFormat: 'how the date is written', singleValueAsString: 'one value without a list', fileExtensions: 'kinds of files',
  customType: 'field of a script', translate: 'translated', path: 'folder', contentTypes: 'page types', excludeSubdir: 'folders inside it', filePrefix: 'what file names start with', previewPath: 'address on the site', disableCreation: 'new pages', pageBundle: 'every page in its own folder', clearEmpty: 'leave empty fields out',
  fileType: 'file type', template: 'text to start with', isSubContent: 'inside another page', allowAsSubContent: 'inside another page', postScript: 'script for new pages', script: 'file', command: 'program', bulk: 'for several pages', id: 'name', schema: 'form', file: 'file', labelField: 'name in the list',
};
const FLAGS = new Set(['required', 'hidden', 'multiple', 'single', 'pageBundle', 'clearEmpty']);

function parts(before: Item, after: Item, skip: string[]): string[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !skip.includes(k) && !same(before[k], after[k]) && !(!before[k] && !after[k]));
  return [...new Set(keys.map((k) => {
    const name = PARTS[k] ?? k;
    return FLAGS.has(k) ? `${after[k] ? '' : 'not '}${name}` : name;
  }))];
}

function describeList(before: Item[], after: Item[], what: typeof FIELD, where: string): string[] {
  const out: string[] = [];
  const pairs: Array<[Item, Item]> = [];
  const [gone, added] = [new Set(before), new Set(after)];
  for (const a of after) {
    const b = [...gone].find((x) => what.key(x) === what.key(a));
    if (b) {
      pairs.push([b, a]);
      gone.delete(b);
      added.delete(a);
    }
  }
  // One with another name in the same place is the same one, renamed.
  const renamed: string[] = [];
  for (const a of [...added]) {
    const b = before[after.indexOf(a)];
    if (b && gone.has(b) && before.length === after.length) {
      pairs.push([b, a]);
      gone.delete(b);
      added.delete(a);
      if (what.name(a) !== what.name(b)) {
        renamed.push(`The ${what.one} ${q(what.name(b))}${where} is called ${q(what.name(a))} now.`);
      }
    }
  }
  const say = (verb: string, items: Set<Item>) => {
    if (items.size > 0) {
      const names = [...items].map((i) => q(what.name(i)));
      out.push(`${verb} ${items.size === 1 ? `${what.one} ` : `${what.many}: `}${listed(names)}${where}.`);
    }
  };
  say('New', added);
  say('Removed', gone);
  out.push(...renamed);
  for (const [b, a] of pairs) {
    const name = q(what.name(a));
    const own = parts(b, a, ['fields', ...(renamed.length > 0 && what.name(a) !== what.name(b) ? ['name', 'title', 'id', 'path'] : [])]);
    if (own.length > 0) {
      out.push(`Changed for the ${what.one} ${name}${where}: ${listed(own)}.`);
    }
    if (!same(b.fields, a.fields)) {
      const deeper = what === FIELD ? ` → ${what.name(a)}` : '';
      out.push(...describeList(items(b.fields), items(a.fields), FIELD, deeper ? `${where}${deeper}` : ` in ${name}`));
    }
  }
  const order = pairs.map(([b]) => before.indexOf(b));
  const now = pairs.map(([, a]) => after.indexOf(a));
  const sorted = now.map((_, i) => i).sort((x, y) => now[x] - now[y]).map((i) => order[i]);
  if (sorted.some((n, i) => i > 0 && n < sorted[i - 1])) {
    out.push(`Another order of the ${what.many}${where}.`);
  }
  return out;
}
const items = (v: unknown): Item[] => (Array.isArray(v) ? v.filter(isItem) : []);

function show(value: unknown): string | null {
  if (typeof value === 'boolean') {
    return value ? 'on' : 'off';
  }
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? q(value.replace('[[workspace]]/', '')) : null;
  return text && text.length <= 80 ? text : null;
}

/** One sentence for each change, in the order of the file. */
export function describeChanges(before: Raw, after: Raw): string[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !same(before[k], after[k]) && k !== '$schema');
  return keys.flatMap((key): string[] => {
    const [was, is] = [before[key], after[key]];
    const what = LISTS[key];
    if (what && (Array.isArray(was) || Array.isArray(is))) {
      return describeList(items(was), items(is), what, '');
    }
    if (key === SNIPPETS) {
      const named = (v: unknown) => (isItem(v) ? Object.entries(v).map(([name, s]) => ({ ...(isItem(s) ? s : {}), title: name })) : []);
      return describeList(named(was), named(is), { one: 'snippet', many: 'snippets', name: (i) => String(i.title), key: (i) => String(i.title) }, '');
    }
    const name = q(nameOfSetting(key));
    if (is === undefined) {
      return [`${name} is not set any more.`];
    }
    const [a, b] = [show(was), show(is)];
    if (Array.isArray(is) && is.every((v) => typeof v === 'string') && (was === undefined || Array.isArray(was))) {
      const [old, next] = [(was ?? []) as unknown[], is as string[]];
      const [more, less] = [next.filter((v) => !old.includes(v)), old.filter((v) => !next.includes(v as string))];
      return [`${name}: ${[more.length > 0 && `added ${listed(more.map(q))}`, less.length > 0 && `removed ${listed(less.map(q))}`].filter(Boolean).join(', ') || 'another order'}.`];
    }
    return [b === null ? `${name} is ${was === undefined ? 'set' : 'changed'}.` : typeof is === 'boolean' ? `${name} is ${b}.` : a === null ? `${name} is ${b}.` : `${name} goes from ${a} to ${b}.`];
  });
}
