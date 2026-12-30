// Data files: JSON or YAML lists (or one object) edited with the form their schema describes.

import { isMap, isScalar, isSeq, parse as parseYaml, parseDocument, stringify } from 'yaml';
import type { DataFile, Schema } from './types';

export type Entry = Record<string, unknown>;

export interface DataContent {
  /** A list of entries, or one object. */
  value: unknown[] | Entry;
  /** Why this file can't be edited here. */
  problem?: string;
}

export function readData(text: string, file: DataFile): DataContent {
  const single = !!file.singleEntry;
  if (!text.trim()) {
    return { value: single ? {} : [] };
  }
  let value: unknown;
  try {
    value = file.fileType === 'json' ? JSON.parse(text.replace(/^\uFEFF/, '')) : parseYaml(text);
  } catch (e) {
    return { value: [], problem: `This file has an error: ${(e as Error).message.split('\n')[0]}` };
  }
  if (Array.isArray(value)) {
    return { value };
  }
  if (value && typeof value === 'object') {
    // The extension writes `{}` when it creates a file for a list.
    return !single && Object.keys(value).length === 0 ? { value: [] } : { value: value as Entry };
  }
  return { value: [], problem: 'This file does not hold a list or an object.' };
}

export function writeData(text: string, value: unknown, file: DataFile): string {
  const end = !text || /\n$/.test(text) ? '\n' : '';
  if (file.fileType === 'json') {
    const indent = /^[[{]\r?\n([ \t]+)/.exec(text)?.[1] ?? 2;
    return JSON.stringify(value, null, indent) + end;
  }
  // Comments sit on the nodes of the document, so replace only what changed.
  const doc = parseDocument(text);
  if (doc.errors.length === 0 && doc.contents !== null) {
    merge(doc, [], doc.toJS(), value);
    return doc.toString({ lineWidth: 0 });
  }
  return stringify(value, { lineWidth: 0 });
}

function merge(doc: ReturnType<typeof parseDocument>, path: Array<string | number>, before: unknown, after: unknown) {
  if (JSON.stringify(before) === JSON.stringify(after)) {
    return;
  }
  const plain = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v);
  const node = path.length > 0 ? doc.getIn(path, true) : doc.contents;
  if ((isSeq(node) || isMap(node)) && node.items.length === 0) {
    // `[]` is how an empty one starts; what is added to it is written on lines of its own.
    node.flow = false;
  }
  if (Array.isArray(before) && Array.isArray(after) && isSeq(node)) {
    // Entries keep their own node, and with it their comments, when others are added,
    // removed or moved around them.
    const same = (i: number, v: unknown) => JSON.stringify(before[i]) === JSON.stringify(v);
    const free = new Set(before.keys());
    const take = (i: number) => (free.delete(i), i);
    const from = after.map((v, i) => (free.has(i) && same(i, v) ? take(i) : -1));
    after.forEach((v, i) => {
      const match = from[i] < 0 ? [...free].find((n) => same(n, v)) : undefined;
      from[i] = match === undefined ? from[i] : take(match);
    });
    // What is left was edited in place, or is new.
    from.forEach((n, i) => n < 0 && free.has(i) && (from[i] = take(i)));
    const items = [...node.items];
    const first = items[0] as { commentBefore?: string | null } | undefined;
    const heading = first?.commentBefore;
    if (heading && from[0] !== 0) {
      // A comment above the list is about the list, not about its first entry.
      first.commentBefore = null;
      node.commentBefore = heading;
    }
    node.items = after.map((v, i) => (from[i] < 0 ? doc.createNode(v) : items[from[i]]));
    after.forEach((v, i) => from[i] >= 0 && merge(doc, [...path, i], before[from[i]], v));
  } else if (plain(before) && plain(after)) {
    Object.keys(before).filter((k) => !(k in after)).forEach((k) => doc.deleteIn([...path, k]));
    Object.entries(after).forEach(([k, v]) => (k in before ? merge(doc, [...path, k], before[k], v) : doc.setIn([...path, k], doc.createNode(v))));
  } else if (isScalar(node) && (after === null || typeof after !== 'object')) {
    node.value = after;
  } else if (path.length === 0) {
    doc.contents = doc.createNode(after) as typeof doc.contents;
  } else {
    doc.setIn(path, doc.createNode(after));
  }
}

export const typeOf = (s: Schema | undefined): string => {
  const type = Array.isArray(s?.type) ? s.type.find((t) => t !== 'null') : s?.type;
  return type ?? (s?.properties ? 'object' : s?.items ? 'array' : 'string');
};

export function emptyValue(schema: Schema | undefined): unknown {
  if (schema?.default !== undefined) {
    return structuredClone(schema.default);
  }
  switch (typeOf(schema)) {
    case 'object': return Object.fromEntries(Object.entries(schema?.properties ?? {}).flatMap(([k, s]) => (s?.default === undefined ? [] : [[k, structuredClone(s.default)]])));
    case 'array': return [];
    default: return undefined;
  }
}

/** Whether a value has the shape its schema says, so that a form for it loses nothing. */
export function fits(value: unknown, schema: Schema | undefined): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  switch (typeOf(schema)) {
    case 'object': return typeof value === 'object' && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'boolean': return typeof value === 'boolean';
    case 'number': case 'integer': return typeof value === 'number';
    default: return typeof value !== 'object';
  }
}

export function labelOf(entry: unknown, file: DataFile, index: number): string {
  const value = file.labelField?.split('.').reduce<unknown>((o, k) => (o as Entry | undefined)?.[k], entry);
  return value === undefined || value === null || value === '' ? `Entry ${index + 1}` : String(value);
}
