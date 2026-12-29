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
}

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

/** Paragraphs, with a block of code as one of them. */
function blocks(text: string): string[] {
  const out: string[] = [];
  let open = '';
  for (const part of text.replace(/\r\n/g, '\n').split(/\n[ \t]*\n+/)) {
    const fences = part.match(/^\s*(```|~~~)/gm)?.length ?? 0;
    open = open ? `${open}\n\n${part}` : part;
    if (fences % 2 === (open === part ? 0 : 1) || out.length > 5000) {
      out.push(open);
      open = '';
    }
  }
  return [...out, open].map((b) => b.replace(/^\n+|\s+$/g, '')).filter(Boolean);
}

const headingOf = (block: string) => /^#{1,6}\s+(.+?)\s*#*$/m.exec(block.split('\n')[0])?.[1];

/** Null when the page can't be told apart in details and paragraphs. `nameOf`: how a detail is called in the form. */
export function readChanges(before: string, after: string, nameOf: (field: string) => string = (f) => f): Passage[] | null {
  const [a, b] = [parseFile(before), parseFile(after)];
  if ((before && !a.editable) || (after && !b.editable)) {
    return null;
  }
  const names = [...new Set([...Object.keys(b.data), ...Object.keys(a.data)])].filter((n) => !sameValue(a.data[n], b.data[n]));
  const details = names.map((n): Passage => ({ where: nameOf(n), detail: true, parts: compareValues(said(a.data[n]), said(b.data[n])) })).filter((p) => p.parts.length > 0);
  const steps = align(blocks(a.body), blocks(b.body));
  if (!steps) {
    return null;
  }
  const text: Passage[] = [];
  let where = '';
  for (let i = 0; i < steps.length; ) {
    if (steps[i].sign === ' ') {
      where = headingOf(steps[i++].text) ?? where;
      continue;
    }
    const [gone, came]: [string[], string[]] = [[], []];
    for (; i < steps.length && steps[i].sign !== ' '; i++) {
      (steps[i].sign === '-' ? gone : came).push(steps[i].text);
    }
    for (let n = 0; n < Math.max(gone.length, came.length); n++) {
      text.push({ where, detail: false, parts: compareWords(gone[n] ?? '', came[n] ?? '') });
      where = (came[n] !== undefined && headingOf(came[n])) || where;
    }
  }
  return [...details, ...text];
}
