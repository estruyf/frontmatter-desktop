// Reading and editing front matter.
//
// Edits are spliced into the original text: only the lines of a field that changed are
// rewritten, so comments, ordering, quoting and spacing elsewhere survive and a commit
// shows exactly what the editor changed. Every splice is re-parsed and checked before it is
// accepted.
//
// Front matter is only ever parsed as data. The `---js` form other parsers evaluate is
// treated as unsupported.

import { parse as parseToml } from 'smol-toml';
import { Document, isMap, isScalar, isSeq, parseDocument, visit, type Pair, type Scalar } from 'yaml';
import type { FrontMatterData, SiteConfig } from './types';

export type Kind = 'yaml' | 'toml' | 'json' | 'none' | 'unsupported';

export interface Parsed {
  kind: Kind;
  data: FrontMatterData;
  /** With `\n` line endings, whatever the file uses. */
  body: string;
  /** Whether fields can be edited. The body always can. */
  editable: boolean;
  /** Why fields can't be edited. */
  problem?: string;
}

export class FrontMatterError extends Error {}

interface Parts {
  kind: Kind;
  bom: string;
  open: string;
  raw: string;
  close: string;
  body: string;
}

/** Template files (`title: {{ x }}`) parse as odd maps; no need to log each one. */
const QUIET = { logLevel: 'error' } as const;

const BLOCK = /^(---|\+\+\+)([^\r\n]*)(\r?\n)([\s\S]*?)(^\1[ \t]*(?:\r?\n|$))/m;

function split(text: string): Parts {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const rest = text.slice(bom.length);
  const none: Parts = { kind: 'none', bom, open: '', raw: '', close: '', body: rest };

  const m = BLOCK.exec(rest);
  if (m && m.index === 0) {
    const tag = m[2].trim().toLowerCase();
    const isToml = m[1] === '+++';
    const kind: Kind = tag && tag !== 'yaml' ? 'unsupported' : isToml ? 'toml' : 'yaml';
    return { kind, bom, open: m[1] + m[2] + m[3], raw: m[4], close: m[5], body: rest.slice(m[0].length) };
  }
  // Hugo's JSON front matter is a bare object at the top of the file.
  if (/^\{\s*(\r?\n|")/.test(rest)) {
    return { ...none, kind: 'json' };
  }
  return none;
}

/** The part of a file the content list needs. */
export function frontMatterHead(text: string): string {
  const p = split(text);
  return p.bom + p.open + p.raw + p.close;
}

/** What is between the lines around the front matter, to change by hand. `fence`: those lines, and
 *  `offset`: where it starts. A page without front matter gets that of YAML. */
export function frontMatterInside(text: string): { text: string; fence: string; offset: number; there: boolean } {
  const p = split(text);
  const there = p.open !== '';
  return { text: p.raw.replace(/\r?\n$/, ''), fence: there ? p.open.trimEnd() : '---', offset: p.bom.length + p.open.length, there };
}

/** The file with other text there. The text of the page stays exactly as it is. */
export function withInside(text: string, inside: string): string {
  const p = split(text);
  const raw = inside && `${inside}\n`;
  return p.open ? p.bom + p.open + raw + p.close + p.body : raw ? `${p.bom}---\n${raw}---\n${p.body}` : text;
}

export function parseFile(text: string): Parsed {
  const p = split(text);
  const body = p.body.replace(/\r\n/g, '\n');
  const locked = (problem: string, data: FrontMatterData = {}): Parsed => ({ kind: p.kind, data, body, editable: false, problem });

  switch (p.kind) {
    case 'none':
      return { kind: 'none', data: {}, body, editable: true };
    case 'json':
      return locked('This file has JSON front matter, which can only be edited in VS Code for now.');
    case 'unsupported':
      return locked('This type of front matter is not supported here.');
    case 'toml':
      try {
        return locked('This file has TOML front matter. Its fields can only be changed under Raw.', parseToml(p.raw));
      } catch {
        return locked('The TOML front matter in this file has an error.');
      }
    default: {
      const doc = parseDocument(p.raw, QUIET);
      if (doc.errors.length > 0) {
        return locked(`The front matter in this file has an error: ${doc.errors[0].message.split('\n')[0]}`);
      }
      if (doc.contents === null) {
        return { kind: 'yaml', data: {}, body, editable: true };
      }
      if (!isMap(doc.contents) || doc.contents.flow) {
        return locked('The front matter in this file has an unusual layout, so its fields are read-only here.');
      }
      try {
        return { kind: 'yaml', data: doc.toJS() as FrontMatterData, body, editable: true };
      } catch {
        return locked('The front matter in this file could not be read.');
      }
    }
  }
}

/** What someone who typed the front matter has to put right, and where that is in the text. */
export function whatIsWrong(text: string): { line: number; offset: number; text: string } | null {
  const p = split(text);
  const wrong = (offset: number, why: string) => ({ line: text.slice(0, offset).split('\n').length, offset, text: why });
  const start = p.bom.length + p.open.length;
  if (p.kind === 'none') {
    const open = /^(---|\+\+\+)[ \t]*(?:\r?\n|$)/.exec(p.body);
    return open ? wrong(p.bom.length, `the front matter has no line with ${open[1]} at its end`) : null;
  }
  if (p.kind === 'toml') {
    try {
      parseToml(p.raw);
      return null;
    } catch (e) {
      const line = Math.max(1, (e as { line?: number }).line ?? 1);
      return wrong(start + p.raw.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0), 'this is not written as TOML');
    }
  }
  if (p.kind !== 'yaml') {
    return null;
  }
  const doc = parseDocument(p.raw, QUIET);
  if (doc.errors.length > 0) {
    const [{ pos, message }] = doc.errors;
    const quote = /^Missing closing (["'])quote/.exec(message)?.[1];
    if (quote) {
      // It is only missed at the end of everything, which is not where someone has to look.
      let opened = 0;
      visit(doc, { Scalar: (_, node) => void (/^QUOTE/.test(node.type ?? '') && node.range && node.range[0] < pos[0] && (opened = Math.max(opened, node.range[0]))) });
      return wrong(start + opened, `the ${quote} that starts here has no ${quote} at its end`);
    }
    const why = message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
    return wrong(Math.min(start + pos[0], text.length), why[0].toLowerCase() + why.slice(1));
  }
  return doc.contents !== null && !isMap(doc.contents) ? wrong(start, 'each line needs a name and a value, such as “title: My page”') : null;
}

export type WriteOptions = Pick<SiteConfig, 'indentArrays' | 'quoteStrings' | 'commaSeparatedFields'>;

/** Apply field changes and a new body. `undefined` removes a field. */
export function updateFile(text: string, changes: FrontMatterData, body: string, options: WriteOptions): string {
  const p = split(text);
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const withEol = (s: string) => (eol === '\n' ? s : s.replace(/\r?\n/g, eol));

  const nextBody = body === p.body.replace(/\r\n/g, '\n') ? p.body : withEol(body);
  if (Object.keys(changes).length === 0) {
    return p.bom + p.open + p.raw + p.close + nextBody;
  }

  const parsed = parseFile(text);
  if (!parsed.editable) {
    throw new FrontMatterError(parsed.problem);
  }

  const wanted: FrontMatterData = { ...parsed.data };
  let raw = p.raw;
  for (const [key, value] of Object.entries(changes)) {
    const stored = toStored(key, value, options);
    if (stored === undefined) {
      delete wanted[key];
    } else {
      wanted[key] = stored;
    }
    raw = splice(raw, key, stored, options, withEol, eol);
  }

  const next =
    p.kind === 'none'
      ? `${p.bom}---${eol}${raw}---${eol}${nextBody && !/^\r?\n/.test(nextBody) ? eol : ''}${nextBody}`
      : p.bom + p.open + raw + p.close + nextBody;

  // The one promise this function makes: exactly the requested fields changed. Anchors,
  // merge keys and other rarities can break a splice, and then the file must not be saved.
  const check = parseFile(next);
  if (!check.editable || !sameValue(check.data, wanted)) {
    throw new FrontMatterError('This change could not be written safely. Edit this field in VS Code.');
  }
  return next;
}

function toStored(key: string, value: unknown, options: WriteOptions): unknown {
  return options.commaSeparatedFields.includes(key) && Array.isArray(value) ? value.join(', ') : value;
}

function splice(raw: string, key: string, value: unknown, options: WriteOptions, withEol: (s: string) => string, eol: string): string {
  const doc = parseDocument(raw, QUIET);
  const pairs = isMap(doc.contents) ? (doc.contents.items as Pair<Scalar, unknown>[]) : [];
  const pair = pairs.find((x) => isScalar(x.key) && String(x.key.value) === key);

  if (!pair) {
    if (value === undefined) {
      return raw;
    }
    const lead = raw && !/\n$/.test(raw) ? eol : '';
    return raw + lead + withEol(render(key, value, raw, options)) + eol;
  }

  const start = pair.key.range![0];
  const node = pair.value as { range?: [number, number, number] } | null;
  let end = node?.range ? node.range[1] : pair.key.range![1];
  if (!node?.range || end < pair.key.range![1]) {
    end = raw.indexOf(':', pair.key.range![1] - 1) + 1;
  }
  // Block scalars and collections end past their line break; leave that break in place.
  const tail = /[\r\n\s]*$/.exec(raw.slice(start, end))![0];
  end -= tail.length;

  if (value === undefined) {
    const lineEnd = raw.indexOf('\n', end);
    return raw.slice(0, start) + (lineEnd === -1 ? '' : raw.slice(lineEnd + 1));
  }
  return raw.slice(0, start) + withEol(render(key, value, raw.slice(start, end), options, pair.value)) + raw.slice(end);
}

/** Words YAML 1.1 readers (Jekyll, some Hugo setups) turn into booleans or numbers. */
const AMBIGUOUS = /^(y|yes|n|no|on|off)$|^[-+]?\d[\d_]*(:[0-5]?\d)+$/i;

function render(key: string, value: unknown, near: string, options: WriteOptions, previous?: unknown): string {
  const doc = new Document({ [key]: value });
  const quote = isScalar(previous) && typeof previous.value === 'string' ? previous.type : undefined;
  // In a list, what was there already stays written as it was; only what is new follows the settings.
  const written = new Map<string, Scalar.Type>();
  if (isSeq(previous)) {
    for (const item of previous.items) {
      if (isScalar(item) && typeof item.value === 'string' && (item.type === 'PLAIN' || item.type === 'QUOTE_DOUBLE' || item.type === 'QUOTE_SINGLE')) {
        written.set(item.value, item.type);
      }
    }
  }
  visit(doc, {
    Scalar(position, node) {
      if (position === 'key' || typeof node.value !== 'string') {
        return;
      }
      if (typeof value === 'string' && (quote === 'QUOTE_DOUBLE' || quote === 'QUOTE_SINGLE')) {
        node.type = quote;
      } else if (typeof position === 'number' && written.has(node.value)) {
        node.type = written.get(node.value);
      } else if (options.quoteStrings || AMBIGUOUS.test(node.value)) {
        node.type = 'QUOTE_DOUBLE';
      }
    },
  });
  // Follow the list style already in the file before falling back to the site's setting.
  const indentSeq = /^- /m.test(near) ? false : /^ +- /m.test(near) ? true : options.indentArrays;
  return doc.toString({ lineWidth: 0, indentSeq }).replace(/\n$/, '');
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => k in b && sameValue((a as FrontMatterData)[k], (b as FrontMatterData)[k]));
  }
  return false;
}
