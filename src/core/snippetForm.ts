// Making a snippet: a text with blanks, each with a label and how it is asked for. The screen
// never shows brackets. Inside the app a blank is kept between two characters that nobody can
// type, so that a “[” next to it is just a “[”. The settings get the usual `[[name]]`.

import { camel } from './dataForm';
import type { SettingsSource } from './dataForm';
import { patchAt, renameKey, setAt } from './jsonc';
import { originOf, ownSnippets, SNIPPETS } from './settings';
import { MEDIA_BLANKS, SELECTED, tryRender } from './snippets';
import type { Choice, Field, Snippet } from './types';

export const OPEN = '\uE000';
export const CLOSE = '\uE001';
export const BLANK = /\uE000([^\uE000\uE001]*)\uE001/g;

/** `media`: comes from the image. `other`: set up by hand in a way that has no control here. */
export type BlankKind = 'text' | 'long' | 'choice' | 'selection' | 'media' | 'other';
export interface Blank {
  /** What the text calls it. For a new one that is made from the title when it is saved. */
  name: string;
  title: string;
  kind: BlankKind;
  /** What it starts with. */
  start: string;
  /** One on each line. */
  choices: string[];
  /** As it is in the settings. */
  raw?: Field;
  /** The name stays: someone typed it. */
  named?: boolean;
}
export interface SnippetForm {
  title: string;
  description: string;
  body: string;
  media: boolean;
  /** What is known of the blanks; the text says which there are, and in which order. */
  blanks: Blank[];
}

type Tags = [open: string, close: string];
const USUAL: Tags = ['[[', ']]'];
const OTHERS: Tags[] = [USUAL, ['<%', '%>'], ['((', '))'], ['[%', '%]'], ['@@', '@@']];
const tagsOf = (s: Pick<Snippet, 'openingTags' | 'closingTags'>): Tags => [s.openingTags || USUAL[0], s.closingTags || USUAL[1]];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with its blanks as this screen keeps them. */
export const readBody = (body: string, [open, close]: Tags = USUAL) => body.replace(new RegExp(`${escape(open)}(\\{[\\s\\S]*?\\}|[\\s\\S]*?)${escape(close)}`, 'g'), (_, inner: string) => `${OPEN}${inner}${CLOSE}`);
const putTags = (body: string, [open, close]: Tags) => body.replace(BLANK, (_, inner: string) => `${open}${inner}${close}`);

/** The text for the settings. When its own marks would run into the text, such as in
 *  `![[[alt]]]`, it gets other ones; Front Matter lets each snippet have its own. */
export function writeBody(body: string, own: Tags = USUAL): { body: string; tags: Tags } | null {
  for (const tags of [own, ...OTHERS]) {
    const text = putTags(body, tags);
    if (readBody(text, tags) === body) {
      return { body: text, tags };
    }
  }
  return null;
}

export interface Piece {
  text: string;
  /** Absent for plain text. `part`: the start or the end of a part that is not always there. */
  name?: string;
  part?: 'if' | 'unless' | 'end' | 'code';
}
/** What is between the two marks. */
export function readTag(inner: string): Pick<Piece, 'name' | 'part'> {
  const [, sign, name] = /^\s*([&{#^/!>=]?)\s*([\s\S]*?)\s*\}?\s*$/.exec(inner)!;
  const part = ({ '#': 'if', '^': 'unless', '/': 'end', '!': 'code', '>': 'code', '=': 'code' } as const)[sign as '#'];
  return part ? { name, part } : { name };
}
export function piecesOf(body: string): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (const m of body.matchAll(BLANK)) {
    if (m.index > at) {
      pieces.push({ text: body.slice(at, m.index) });
    }
    pieces.push({ text: m[0], ...readTag(m[1]) });
    at = m.index + m[0].length;
  }
  return at < body.length ? [...pieces, { text: body.slice(at) }] : pieces;
}

/** What the snippet becomes, and which parts of it were filled in: `name` is there for those,
 *  also when nothing is filled in yet. Null when a part is not closed. */
export function filledPieces(snippet: Snippet, values: Record<string, string>): Array<{ text: string; name?: string }> | null {
  const text = tryRender(snippet, values);
  if (text === null) {
    return null;
  }
  const [open, close] = tagsOf(snippet);
  const names: string[] = [];
  const body = readBody(snippet.body, [open, close]).replace(BLANK, (_, inner: string) => {
    const { name, part } = readTag(inner);
    const tag = `${open}${inner}${close}`;
    return name && !part ? `\uE002${names.push(name) - 1}\uE003${tag}\uE004` : tag;
  });
  const marked = tryRender({ ...snippet, body }, values) ?? '';
  const pieces: Array<{ text: string; name?: string }> = [];
  let at = 0;
  for (const m of marked.matchAll(/\uE002(\d+)\uE003([^\uE004]*)\uE004/g)) {
    pieces.push({ text: marked.slice(at, m.index) }, { text: m[2], name: names[Number(m[1])] });
    at = m.index + m[0].length;
  }
  pieces.push({ text: marked.slice(at) });
  // What is shown is always what is copied.
  return pieces.map((p) => p.text).join('') === text ? pieces.filter((p) => p.text || p.name) : [{ text }];
}
const namesIn = (body: string) => [...new Set(piecesOf(body).filter((p) => p.name && !p.part).map((p) => p.name!))];

const asText = (c: string | Choice) => (typeof c === 'string' ? c : c?.title || c?.id || '');
function readField(f: Field): Blank {
  const kind: BlankKind = f.default === SELECTED || (f.default === undefined && f.name === 'selection') ? 'selection' : f.type === 'choice' ? 'choice' : f.type === 'string' ? (f.single ? 'text' : 'long') : 'other';
  return { name: f.name, title: f.title ?? '', kind, start: f.default === undefined || f.default === null || f.default === SELECTED ? '' : String(f.default), choices: (f.choices ?? []).filter(Boolean).map(asText), raw: f, named: true };
}

export const formOf = (s: Snippet): SnippetForm => ({
  title: s.title, description: s.description ?? '', body: readBody(s.body, tagsOf(s)), media: !!s.isMediaSnippet, blanks: s.fields.filter((f) => f?.name).map(readField),
});

/** The blanks to show: those in the text, in its order. */
export const blanksOf = (form: SnippetForm): Blank[] =>
  namesIn(form.body).map((name) => {
    const known = form.blanks.find((b) => b.name === name);
    if (form.media && MEDIA_BLANKS[name]) {
      return { ...(known ?? { name, start: '', choices: [], named: true }), title: known?.title || MEDIA_BLANKS[name], kind: 'media' };
    }
    // Typed by hand: a line of text, by the name it has there.
    return known ?? { name, title: MEDIA_BLANKS[name] ?? (name === 'selection' ? 'Selected text' : name), kind: name === 'selection' ? 'selection' : 'text', start: '', choices: [], named: true };
  });
export const labelOf = (b: Blank | undefined, name = '') => (b ? b.title.trim() || (b.raw ? b.name : '') : name);

const choicesIn = (b: Blank) => [...new Set(b.choices.map((c) => c.trim()).filter(Boolean))];
function writeField(b: Blank): Field {
  if (b.raw && (b.kind === 'other' || JSON.stringify(readField(b.raw)) === JSON.stringify({ ...readField(b.raw), ...pick(b) }))) {
    return b.raw;
  }
  const { default: _default, single: _single, choices, type: _type, ...rest } = b.raw ?? ({} as Field);
  const value = b.kind === 'selection' ? SELECTED : b.start;
  const single = b.kind === 'text' || (b.kind === 'selection' && !!b.raw?.single);
  const next: Field = {
    ...rest, name: b.name, title: b.title.trim() || b.name, type: b.kind === 'choice' ? 'choice' : 'string',
    ...(single && { single: true }), // Without one, `selection` would start with what is selected.
    ...((value !== '' || b.name === 'selection') && { default: value }),
    // One that has an id next to its name keeps it.
    ...(b.kind === 'choice' && { choices: choicesIn(b).map((c) => choices?.find((o) => o && asText(o) === c) ?? c) }),
  };
  // In the order it had, so that only what changed is written.
  return Object.fromEntries([...Object.keys(b.raw ?? {}).filter((k) => k in next), ...Object.keys(next)].map((k) => [k, next[k as keyof Field]])) as unknown as Field;
}
const pick = ({ title, kind, start, choices }: Blank) => ({ title, kind, start, choices });

/** The form as a snippet, to fill in. */
export const snippetOf = (form: SnippetForm): Snippet => ({
  title: form.title, description: form.description || undefined, body: form.body, openingTags: OPEN, closingTags: CLOSE, isMediaSnippet: form.media,
  fields: blanksOf(form).filter((b) => b.kind !== 'media' || form.blanks.some((k) => k.name === b.name)).map((b) => ({ ...writeField(b), title: labelOf(b) || 'No name yet' })),
});

/** What is wrong with it, for who makes it. `taken`: the names of the other snippets. */
export function problemsIn(form: SnippetForm, taken: string[]): string[] {
  const blanks = blanksOf(form);
  const title = form.title.trim();
  return [
    ...(!title ? ['Give it a name.'] : taken.includes(title) ? [`There already is a snippet with the name “${title}”.`] : []),
    ...(!form.body.trim() ? ['Write the text that it puts in your page.'] : []),
    ...(blanks.some((b) => !labelOf(b)) ? ['Give everything there is to fill in a name.'] : []),
    ...blanks.filter((b) => b.kind === 'choice' && !choicesIn(b).length && !b.raw).map((b) => `Say what there is to choose from for “${labelOf(b) || 'No name yet'}”.`),
    ...(tryRender(snippetOf(form), {}) === null ? ['A part of the text has a start but no end, or the other way around. Take out both.'] : writeBody(form.body) ? [] : ['This text can’t be kept: too many kinds of brackets are next to something to fill in.']),
  ];
}

export function freeName(wanted: string, taken: string[]): string {
  let name = wanted;
  for (let n = 2; taken.includes(name); n++) {
    name = `${wanted}${n}`;
  }
  return name;
}
export const newBlank = (kind: BlankKind, form: SnippetForm, start = '', name?: string): Blank => ({
  name: name ?? freeName(kind === 'selection' ? 'selection' : 'blank1', [...namesIn(form.body), ...form.blanks.map((b) => b.name)]),
  title: kind === 'selection' ? 'Text' : '', kind, start, choices: kind === 'choice' && start ? [start] : [], ...((kind === 'selection' || name) && { named: true }),
});

/** Between quotes a value may not end them, so there it is written as in HTML. An address
 *  stays as it is. */
export function tagFor(name: string, before: string): string {
  const line = before.slice(before.lastIndexOf('\n') + 1).replace(BLANK, '');
  const quoted = (line.match(/"/g) ?? []).length % 2 === 1;
  return `${OPEN}${quoted && name !== 'mediaUrl' ? '' : '&'}${name}${CLOSE}`;
}

/** Take a blank out of the text. The words that it started with stay. */
export const withoutBlank = (form: SnippetForm, blank: Blank): SnippetForm => ({
  ...form,
  body: form.body.replace(BLANK, (all, inner: string) => (readTag(inner).name === blank.name && readTag(inner).part !== 'code' ? (readTag(inner).part ? '' : blank.start) : all)),
  blanks: form.blanks.filter((b) => b.name !== blank.name),
});

/** Names made from the titles, for the ones that have none of their own. */
export function withNames(form: SnippetForm): SnippetForm {
  const blanks = blanksOf(form);
  const taken = ['selection', 'filename', 'mediaUrl', 'mediaWidth', 'mediaHeight', ...form.blanks.filter((b) => b.named).map((b) => b.name), ...blanks.filter((b) => b.named).map((b) => b.name)];
  const names = new Map<string, string>();
  for (const b of blanks.filter((x) => !x.named)) {
    const name = freeName(camel(b.title) || 'text', taken);
    names.set(b.name, name);
    taken.push(name);
  }
  return {
    ...form,
    body: form.body.replace(BLANK, (all, inner: string) => {
      const { name } = readTag(inner);
      return name && names.has(name) ? `${OPEN}${inner.replace(name, names.get(name)!)}${CLOSE}` : all;
    }),
    blanks: form.blanks.map((b) => ({ ...b, name: names.get(b.name) ?? b.name, named: true })),
  };
}

/** The fields for the settings. One that was never in the text is not ours to throw away. */
function fieldsFor(form: SnippetForm, before?: Snippet): Field[] {
  const now = namesIn(form.body);
  const then = before ? namesIn(formOf(before).body) : [];
  const old = before?.fields ?? [];
  const known = (name: string) => form.blanks.find((b) => b.name === name);
  return [
    ...old.filter((f) => !f?.name || now.includes(f.name) || !then.includes(f.name)).map((f) => (f?.name && known(f.name) ? writeField(known(f.name)!) : f)),
    ...now.filter((n) => !old.some((f) => f?.name === n) && known(n)).map((n) => writeField(known(n)!)),
  ];
}

export interface SnippetPlace {
  source: SettingsSource;
  /** Empty for a file that is one snippet. */
  path: string[];
  raw: Record<string, unknown>;
}
/** Where in the settings a snippet is; null when that can't be changed from here. */
export function placeOfSnippet(sources: SettingsSource[], title: string): SnippetPlace | null {
  const [main, ...extended] = sources.filter((s) => !s.split);
  for (const source of [main, ...extended.reverse()]) {
    const found = Object.entries(ownSnippets(source.raw)).find(([key, s]) => (s?.title || key) === title);
    if (found) {
      return { source, path: [SNIPPETS, found[0]], raw: found[1] as Record<string, unknown> };
    }
  }
  const file = sources.find((s) => s.split && /\/\.?frontmatter\/config\/content\/snippets\//i.test(`/${s.path}`) && (s.raw.title || s.path.split('/').pop()!.replace(/\.json$/, '')) === title);
  return file ? { source: file, path: [], raw: file.raw } : null;
}

const lines = (body: string, list: boolean) => (list || body.includes('\n') ? body.split('\n') : body);
const tagSettings = ([open, close]: Tags) => (open === USUAL[0] && close === USUAL[1] ? {} : { openingTags: open, closingTags: close });

/** The settings with one more snippet. */
export function addSnippet(sources: SettingsSource[], given: SnippetForm): { path: string; text: string } {
  const form = withNames(given);
  const files = sources.filter((s) => !s.split);
  const { path, text, raw } = originOf(files, SNIPPETS) ?? files[0];
  const { body, tags } = writeBody(form.body)!;
  const fields = fieldsFor(form);
  const item = {
    ...(form.description.trim() && { description: form.description.trim() }), body: lines(body, true),
    ...(fields.length > 0 && { fields }), ...tagSettings(tags), ...(form.media && { isMediaSnippet: true }),
  };
  const title = form.title.trim();
  // The name of one that is called something else is taken as well.
  const key = freeName(title, Object.keys(ownSnippets(raw)));
  return { path, text: setAt(text, [SNIPPETS, key], key === title ? item : { title, ...item }) };
}

/** The settings with this snippet changed, and only where it is. */
export function changeSnippet(place: SnippetPlace, given: SnippetForm, before: Snippet): string {
  const form = withNames(given);
  const old = formOf(before);
  const { path, raw } = place;
  let text = place.source.text;
  const set = (key: string, value: unknown) => (text = patchAt(text, [...path, key], raw[key], value));
  if (form.description.trim() !== old.description.trim()) {
    set('description', form.description.trim() || undefined);
  }
  if (form.body !== old.body) {
    const own = tagsOf(before);
    const { body, tags } = writeBody(form.body, own)!;
    set('body', lines(body, Array.isArray(raw.body)));
    if (tags.join() !== own.join()) {
      const next = tagSettings(tags);
      set('openingTags', next.openingTags);
      set('closingTags', next.closingTags);
    }
  }
  const fields = fieldsFor(form, before);
  if (JSON.stringify(fields) !== JSON.stringify(before.fields)) {
    if (fields.length === before.fields.length && fields.every((f, i) => f?.name === before.fields[i]?.name)) {
      fields.forEach((f, i) => (text = patchAt(text, [...path, 'fields', i as never], before.fields[i], f)));
    } else {
      set('fields', fields.length > 0 || raw.fields ? fields : undefined);
    }
  }
  if (form.media !== old.media) {
    set('isMediaSnippet', form.media || undefined);
  }
  const title = form.title.trim();
  if (title === old.title) {
    return text;
  }
  return raw.title || path.length === 0 || ownSnippets(place.source.raw)[title] ? setAt(text, [...path, 'title'], title) : renameKey(text, path, title);
}

export const forgetSnippet = (place: SnippetPlace): string => setAt(place.source.text, place.path, undefined);

export interface SnippetStart {
  title: string;
  hint: string;
  body: string;
  media?: boolean;
  blanks?: Array<Partial<Blank> & { name: string }>;
}
/** To start from. Hugo has pieces of its own for some of these, which it doesn't need HTML for. */
export function startsFor(framework?: string): SnippetStart[] {
  const hugo = framework === 'hugo';
  const text: Partial<Blank> & { name: string } = { name: 'selection', title: 'Text', kind: 'selection' };
  return [
    { title: 'Quote', hint: 'What someone said, with their name', body: '> [[&selection]]\n>\n> — [[&who]]', blanks: [{ ...text, title: 'What was said' }, { name: 'who', title: 'Who said it' }] },
    { title: 'Tip or note', hint: 'Words that stand out from the rest', body: '> **[[&kind]]:** [[&selection]]', blanks: [{ name: 'kind', title: 'Kind', kind: 'choice', start: 'Tip', choices: ['Tip', 'Note', 'Warning'] }, text] },
    { title: 'Image with a caption', hint: 'For the images you add to a page', media: true, body: hugo ? '{{< figure src="[[&mediaUrl]]" alt="[[alt]]" caption="[[caption]]" >}}' : '<figure>\n  <img src="[[&mediaUrl]]" alt="[[alt]]" />\n  <figcaption>[[caption]]</figcaption>\n</figure>' },
    { title: 'Video', hint: 'A player for the videos you add', media: true, body: '<video src="[[&mediaUrl]]" title="[[caption]]" controls></video>' },
    ...(hugo ? [{ title: 'YouTube', hint: 'A video from YouTube', body: '{{< youtube "[[&video]]" >}}', blanks: [{ name: 'video', title: 'Id of the video' }] }] : []),
    { title: 'Button', hint: 'A link that looks like a button', body: '<a class="button" href="[[&link]]">[[&selection]]</a>', blanks: [{ ...text, title: 'Text on the button' }, { name: 'link', title: 'Goes to', start: 'https://' }] },
    { title: 'Code', hint: 'A block of code, with its language', body: '```[[&language]]\n[[&selection]]\n```', blanks: [{ name: 'language', title: 'Language', kind: 'choice', start: 'js', choices: ['js', 'ts', 'html', 'css', 'json', 'bash'] }, { ...text, title: 'Code' }] },
    { title: 'Folded text', hint: 'Opens when someone clicks its title', body: '<details>\n<summary>[[&title]]</summary>\n\n[[&selection]]\n\n</details>', blanks: [{ name: 'title', title: 'Title' }, text] },
  ];
}
export const formFrom = (s: SnippetStart): SnippetForm => ({
  title: s.title, description: '', body: readBody(s.body), media: !!s.media,
  blanks: (s.blanks ?? []).map((b) => ({ title: '', kind: 'text' as const, start: '', choices: [], named: true, ...b })),
});
