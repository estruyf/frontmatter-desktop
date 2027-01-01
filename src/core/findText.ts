// Finding words, and putting others in their place: in the text of one page, and in all pages.

import { contentTypeFor, fieldsOfItem } from './fields';
import { parseFile, updateFile } from './frontmatter';
import type { Field, FrontMatterData, SiteConfig } from './types';

export interface Wanted {
  find: string;
  /** Capitals count. */
  exact?: boolean;
  /** Not as a part of a longer word. */
  word?: boolean;
}
export interface Range {
  from: number;
  to: number;
}
/** One place it is in. */
export interface Hit {
  /** The name of the field, or '' for the text. */
  where: string;
  before: string;
  found: string;
  after: string;
}

const WORD = '[\\p{L}\\p{M}\\p{N}_]';
/** Null when there is nothing to look for. */
export function finder({ find, exact, word }: Wanted): RegExp | null {
  if (!find) {
    return null;
  }
  const plain = find.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(word ? `(?<!${WORD})${plain}(?!${WORD})` : plain, exact ? 'gu' : 'giu');
}

export function findIn(text: string, wanted: Wanted, most = Infinity): Range[] {
  const found: Range[] = [];
  const by = finder(wanted);
  for (const m of by ? text.matchAll(by) : []) {
    if (found.length >= most) {
      break;
    }
    found.push({ from: m.index, to: m.index + m[0].length });
  }
  return found;
}

/** Addresses in a text: of links and images, also in HTML, and ones that are only an address. */
const ADDRESS = /(?<=\]\()[^()\s]*(?:\([^()\s]*\)[^()\s]*)*|(?<=^ {0,3}\[[^\]\n]+\]:[ \t]*)\S+|(?<=\b(?:src|href|poster|srcset)\s*=\s*)(?:"[^"\n]*"|'[^'\n]*')|\b(?:https?|mailto):[^\s<>"')\]]+/gim;
const isAddress = (value: string) => /^\s*(?:[a-z][a-z\d+.-]*:\S+|\.{0,2}\/\S*|\S+\/\S+|\S+\.[a-z\d]{2,5})\s*$/i.test(value);

/** The places in a text to change: not in an address, unless those count too. */
function places(text: string, wanted: Wanted, addresses: boolean): Range[] {
  const found = findIn(text, wanted);
  if (addresses || found.length === 0) {
    return found;
  }
  const taken = [...text.matchAll(ADDRESS)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
  return found.filter((f) => !taken.some((t) => f.from < t.to && f.to > t.from));
}

const put = (text: string, at: Range[], to: string) => {
  let out = '';
  let from = 0;
  for (const r of at) {
    out += text.slice(from, r.from) + to;
    from = r.to;
  }
  return out + text.slice(from);
};

const AROUND = 40;
const hit = (where: string, text: string, { from, to }: Range): Hit => {
  const [left, right] = [text.slice(Math.max(0, from - AROUND), from), text.slice(to, to + AROUND)];
  const line = (s: string) => s.replace(/\s+/g, ' ');
  return { where, before: (from > AROUND ? '…' : '') + line(left), found: text.slice(from, to), after: line(right) + (to + AROUND < text.length ? '…' : '') };
};

const isGroup = (v: unknown): v is FrontMatterData => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/**
 * Every place in a page, and the page with something else there. In its details only the fields
 * for a text are looked at: what is chosen from a list, a slug or a date is not a text. `to`
 * null: only look.
 */
export function replaceInPage(text: string, path: string, wanted: Wanted, to: string | null, config: SiteConfig, addresses = false): { hits: Hit[]; text: string } {
  const { data, body, editable } = parseFile(text);
  const hits: Hit[] = [];
  const swap = (value: unknown, field: Field): unknown => {
    if (Array.isArray(value)) {
      return value.map((v) => swap(v, field));
    }
    if (typeof value !== 'string' || (!addresses && (field.format === 'url' || isAddress(value))) || field.format === 'color') {
      return value;
    }
    const at = places(value, wanted, addresses);
    at.forEach((r) => hits.push(hit(field.title || field.name, value, r)));
    return at.length > 0 && to !== null ? put(value, at, to) : value;
  };
  const inside = (fields: Field[], values: FrontMatterData): FrontMatterData => Object.fromEntries(Object.entries(values).map(([name, value]) => {
    const field = fields.find((f) => f.name === name);
    if (!field) {
      return [name, value];
    }
    if (field.type === 'fields') {
      return [name, isGroup(value) ? inside(field.fields ?? [], value) : value];
    }
    if (field.type === 'block') {
      return [name, Array.isArray(value) ? value.map((v) => (isGroup(v) ? inside(fieldsOfItem(field, v, config) ?? [], v) : v)) : value];
    }
    return [name, field.type === 'string' || field.type === 'list' ? swap(value, field) : value];
  }));
  const next = editable ? inside(contentTypeFor(data, path, config).fields, data) : data;
  const at = places(body, wanted, addresses);
  at.forEach((r) => hits.push(hit('', body, r)));
  if (to === null || hits.length === 0) {
    return { hits, text };
  }
  const changes = Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(data[k])));
  return { hits, text: updateFile(text, changes, put(body, at, to), config) };
}
