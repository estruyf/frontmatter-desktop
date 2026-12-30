// Two versions of the same file, made into one. What only one side changed is taken over by
// itself; what both changed differently is a question for the person.

import { parseDate } from './dates';
import { align } from './diff';
import { frontMatterHead, parseFile, sameValue, updateFile, whatIsWrong } from './frontmatter';
import { said } from './readable';
import type { FrontMatterData, SiteConfig } from './types';

/** Something both sides changed. `text` is '' when that side took it out. */
export interface Clash {
  id: string;
  /** The name of the detail, or the heading it is under. '' at the start of the text. */
  where: string;
  detail: boolean;
  mine: string;
  theirs: string;
  /** Whether the two can be kept next to each other. */
  both: boolean;
  /** Whether it can be typed as something else. */
  own: boolean;
}
export type Answer = 'mine' | 'theirs' | 'both' | { own: string };
export type Answers = Record<string, Answer | undefined>;
export interface Plan {
  clashes: Clash[];
  /** The file with these answers. Mine for a question that has none. */
  build: (answers: Answers) => string;
}
export interface Sides {
  /** The version both started from; null when both made the file. */
  before: string | null;
  mine: string;
  theirs: string;
}

type Chunk = { same: string[] } | { before: string[]; mine: string[]; theirs: string[] };

const equal = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** For each line of `a`, where it is in `b`. Null when that is too much work to find out. */
function places(a: string[], b: string[]): Array<number | undefined> | null {
  const steps = align(a, b);
  if (!steps) {
    return null;
  }
  const out: Array<number | undefined> = [];
  let at = 0;
  for (const { sign } of steps) {
    if (sign === '+') {
      at++;
    } else {
      out.push(sign === ' ' ? at++ : undefined);
    }
  }
  return out;
}

/** Combine by line: a paragraph in Markdown is one. */
export function combineLines(before: string[], mine: string[], theirs: string[]): Chunk[] {
  const [inMine, inTheirs] = [places(before, mine), places(before, theirs)];
  if (!inMine || !inTheirs) {
    return equal(mine, theirs) ? [{ same: mine }] : [{ before, mine, theirs }];
  }
  const out: Chunk[] = [];
  const add = (lines: string[]) => {
    const last = out.at(-1);
    if (last && 'same' in last) {
      last.same.push(...lines);
    } else if (lines.length > 0) {
      out.push({ same: [...lines] });
    }
  };
  let [b, m, t] = [0, 0, 0];
  while (b < before.length || m < mine.length || t < theirs.length) {
    if (b < before.length && inMine[b] === m && inTheirs[b] === t) {
      add([before[b]]);
      [b, m, t] = [b + 1, m + 1, t + 1];
      continue;
    }
    // Up to the next line that all three have.
    let next = b;
    while (next < before.length && (inMine[next] === undefined || inTheirs[next] === undefined)) {
      next++;
    }
    const [toMine, toTheirs] = next < before.length ? [inMine[next]!, inTheirs[next]!] : [mine.length, theirs.length];
    const [was, a, c] = [before.slice(b, next), mine.slice(m, toMine), theirs.slice(t, toTheirs)];
    if (equal(a, was) || equal(a, c)) {
      add(c);
    } else if (equal(c, was)) {
      add(a);
    } else {
      out.push({ before: was, mine: a, theirs: c });
    }
    [b, m, t] = [next, toMine, toTheirs];
  }
  return out;
}

const plain = (text: string) => text.replace(/\r\n/g, '\n');
const LISTED = /^\s*([-*+]|\d+[.)]|>|\|)/;
const headingOf = (line: string) => /^#{1,6}\s+(.+?)\s*#*$/.exec(line)?.[1];

/** Blank lines around a changed passage are not what someone chooses between. */
const trim = (lines: string[]) => lines.join('\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '').replace(/^[ \t]+$/, '');

function textPlan(before: string, mine: string, theirs: string): Plan {
  const chunks = combineLines(...([before, mine, theirs].map((t) => plain(t).split('\n')) as [string[], string[], string[]]));
  const clashes: Clash[] = [];
  let where = '';
  let fenced = false;
  const ids = chunks.map((chunk) => {
    if ('same' in chunk) {
      for (const line of chunk.same) {
        fenced = /^\s*(```|~~~)/.test(line) ? !fenced : fenced;
        where = (!fenced && headingOf(line)) || where;
      }
      return '';
    }
    const [a, c] = [trim(chunk.mine), trim(chunk.theirs)];
    if (a === c) {
      return '';
    }
    const id = `text ${clashes.length}`;
    clashes.push({ id, where, detail: false, mine: a, theirs: c, both: a !== '' && c !== '', own: true });
    return id;
  });
  return {
    clashes,
    build: (answers) => chunks.flatMap((chunk, i) => {
      if ('same' in chunk) {
        return chunk.same;
      }
      const answer = answers[ids[i]] ?? 'mine';
      if (answer === 'mine' || answer === 'theirs') {
        return chunk[answer];
      }
      const [a, c] = [trim(chunk.mine), trim(chunk.theirs)];
      const text = answer === 'both' ? `${a}${LISTED.test(a.split('\n').at(-1)!) && LISTED.test(c) ? '\n' : '\n\n'}${c}` : answer.own;
      // The blank lines around it stay as they were in mine, or theirs when mine took it out.
      const around = (a ? chunk.mine : chunk.theirs).join('\n');
      const lead = /^(?:[ \t]*\n)*/.exec(around)![0];
      const tail = /(?:\n[ \t]*)*$/.exec(around)![0];
      return `${lead}${text}${tail}`.split('\n');
    }).join('\n'),
  };
}

const isList = (v: unknown): v is unknown[] => Array.isArray(v) && v.every((x) => typeof x !== 'object');

/** `modified`: details with the date of the last change, where the latest one is right.
 *  `nameOf`: how a detail is called in the form. */
export function planCombine({ before, mine, theirs }: Sides, config: SiteConfig, { modified = [], nameOf = (f) => f, page = true }: { modified?: string[]; nameOf?: (field: string) => string; page?: boolean } = {}): Plan {
  const crlf = theirs.includes('\r\n');
  const lines = textPlan(before ?? '', mine, theirs);
  const byLine: Plan = { ...lines, build: (answers) => (crlf ? lines.build(answers).replace(/\n/g, '\r\n') : lines.build(answers)) };
  const [was, a, c] = [parseFile(before ?? ''), parseFile(mine), parseFile(theirs)];
  if (!page || !was.editable || !a.editable || !c.editable) {
    return byLine;
  }
  const settled: FrontMatterData = {};
  const open: Array<{ name: string; id: string }> = [];
  const clashes: Clash[] = [];
  const time = (v: unknown) => parseDate(v, { format: config.dateFormat, timezone: config.timezone })?.getTime() ?? 0;
  for (const name of new Set([...Object.keys(c.data), ...Object.keys(a.data), ...Object.keys(was.data)])) {
    const [old, m, t] = [was.data[name], a.data[name], c.data[name]];
    if (sameValue(m, t) || sameValue(m, old)) {
      continue;
    }
    if (sameValue(t, old) || (modified.includes(name) && time(m) >= time(t))) {
      settled[name] = m;
    } else if (!modified.includes(name)) {
      const id = `field ${name}`;
      open.push({ name, id });
      clashes.push({ id, where: nameOf(name), detail: true, mine: said(m), theirs: said(t), both: isList(m) && isList(t), own: typeof m === 'string' && typeof t === 'string' });
    }
  }
  const text = textPlan(was.body, a.body, c.body);
  // When the front matter combines line by line to the same details, comments and order of both stay.
  const heads = textPlan(frontMatterHead(before ?? ''), frontMatterHead(mine), frontMatterHead(theirs));
  const wanted = Object.fromEntries(Object.entries({ ...c.data, ...settled }).filter(([, v]) => v !== undefined));
  const joined = clashes.length === 0 && heads.clashes.length === 0 ? heads.build({}) : '';
  const base = joined && !whatIsWrong(joined) && sameValue(parseFile(joined).data, wanted) ? (crlf ? joined.replace(/\n/g, '\r\n') : joined) + frontless(theirs) : null;
  const build = (answers: Answers) => {
    const changes: FrontMatterData = base === null ? { ...settled } : {};
    for (const { name, id } of open) {
      const answer = answers[id] ?? 'mine';
      const [m, t] = [a.data[name], c.data[name]];
      if (answer !== 'theirs') {
        changes[name] = answer === 'mine' ? m : answer === 'both' ? [...new Set([...(t as unknown[]), ...(m as unknown[])])] : answer.own;
      }
    }
    return updateFile(base ?? theirs, changes, text.build(answers), config);
  };
  try {
    build({});
  } catch {
    // Front matter that can't be changed detail by detail.
    return byLine;
  }
  return { clashes: [...clashes, ...text.clashes], build };
}

/** The file from where its text starts. */
const frontless = (text: string) => text.slice(frontMatterHead(text).length);

/** Whether every question has an answer. */
export const isSettled = (plan: Plan, answers: Answers) => plan.clashes.every((c) => answers[c.id] !== undefined);
