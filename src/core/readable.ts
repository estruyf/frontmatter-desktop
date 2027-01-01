// What changed in a page, as someone who writes would say it: which detail, and which paragraph
// under which heading. The lines of the file are for who wants to know exactly: see `diff.ts`.

import { stringify } from 'yaml';
import { align, compareWords, type Sign } from './diff';
import { parseFile, sameValue } from './frontmatter';

export interface Passage {
  /** The name of the detail, or the heading it is under. '' at the start of the text. */
  where: string;
  detail: boolean;
  parts: Array<{ sign: Sign; text: string }>;
  /** The lines of the file it is on, the first and the last, in each version that has it. */
  before?: Lines;
  after?: Lines;
}
export type Lines = [number, number];

/** A value as text to read. */
export function said(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value === 'boolean') {
    return value ? 'On' : 'Off';
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object')) {
    return value.join(', ');
  }
  return typeof value === 'object' ? stringify(value).trim() : String(value);
}

/** A date or another single word is replaced as a whole: half a date says nothing. */
function compareValues(before: string, after: string): Passage['parts'] {
  if (/\s/.test(before) || /\s/.test(after)) {
    return compareWords(before, after);
  }
  return ([['-', before], ['+', after]] as const).filter(([, text]) => text).map(([sign, text]) => ({ sign, text }));
}

const newlines = (text: string) => text.split('\n').length - 1;
/** Where the text of a page starts in its file: how many lines are above it. */
const above = (file: string, body: string) => {
  const text = file.replace(/\r\n/g, '\n');
  return text.endsWith(body) ? newlines(text.slice(0, text.length - body.length)) : 0;
};
/** The lines of one detail, above the text. */
function linesOf(file: string, name: string, top: number): Lines | undefined {
  const lines = file.split('\n').slice(0, top);
  const from = lines.findIndex((l) => [name, `"${name}"`, `'${name}'`].some((n) => l.startsWith(n) && /^\s*[:=]/.test(l.slice(n.length))));
  if (from < 0) {
    return undefined;
  }
  const next = lines.findIndex((l, i) => i > from && /^[^\s-]|^(---|\+\+\+)/.test(l));
  return [from + 1, next < 0 ? from + 1 : next];
}

/** Paragraphs, with a block of code as one of them. */
function blocks(text: string): Array<{ text: string; lines: Lines }> {
  const out: Array<{ text: string; lines: Lines }> = [];
  let open = '';
  let [line, start] = [1, 1];
  const close = () => {
    const first = start + (/^\n*/.exec(open)![0].length);
    const text = open.replace(/^\n+|\s+$/g, '');
    if (text) {
      out.push({ text, lines: [first, line - newlines(/\s*$/.exec(open)![0])] });
    }
    open = '';
  };
  // Every second one is the empty lines between two parts.
  for (const [i, part] of text.replace(/\r\n/g, '\n').split(/(\n[ \t]*\n+)/).entries()) {
    if (i % 2) {
      line += newlines(part);
      continue;
    }
    start = open ? start : line;
    line += newlines(part);
    const fences = part.match(/^\s*(```|~~~)/gm)?.length ?? 0;
    open = open ? `${open}\n\n${part}` : part;
    if (fences % 2 === (open === part ? 0 : 1) || out.length > 5000) {
      close();
    }
  }
  close();
  return out;
}

const headingOf = (block: string) => /^#{1,6}\s+(.+?)\s*#*$/m.exec(block.split('\n')[0])?.[1];

/** Null when the page can't be told apart in details and paragraphs. `nameOf`: how a detail is called in the form. */
export function readChanges(before: string, after: string, nameOf: (field: string) => string = (f) => f): Passage[] | null {
  const [a, b] = [parseFile(before), parseFile(after)];
  if ((before && !a.editable) || (after && !b.editable)) {
    return null;
  }
  const names = [...new Set([...Object.keys(b.data), ...Object.keys(a.data)])].filter((n) => !sameValue(a.data[n], b.data[n]));
  const tops = [above(before, a.body), above(after, b.body)];
  const details = names.map((n): Passage => ({ where: nameOf(n), detail: true, parts: compareValues(said(a.data[n]), said(b.data[n])), before: linesOf(before, n, tops[0]), after: linesOf(after, n, tops[1]) })).filter((p) => p.parts.length > 0);
  const [old, now] = [blocks(a.body), blocks(b.body)];
  const steps = align(old.map((x) => x.text), now.map((x) => x.text));
  if (!steps) {
    return null;
  }
  const text: Passage[] = [];
  let where = '';
  let [o, n] = [0, 0];
  const moved = (lines: Lines, by: number): Lines => [lines[0] + by, lines[1] + by];
  for (let i = 0; i < steps.length; ) {
    if (steps[i].sign === ' ') {
      where = headingOf(steps[i++].text) ?? where;
      o++;
      n++;
      continue;
    }
    const [gone, came]: [string[], string[]] = [[], []];
    for (; i < steps.length && steps[i].sign !== ' '; i++) {
      (steps[i].sign === '-' ? gone : came).push(steps[i].text);
    }
    for (let k = 0; k < Math.max(gone.length, came.length); k++) {
      text.push({
        where, detail: false, parts: compareWords(gone[k] ?? '', came[k] ?? ''),
        ...(k < gone.length && { before: moved(old[o + k].lines, tops[0]) }), ...(k < came.length && { after: moved(now[n + k].lines, tops[1]) }),
      });
      where = (came[k] !== undefined && headingOf(came[k])) || where;
    }
    o += gone.length;
    n += came.length;
  }
  return [...details, ...text];
}
