// What can be undone on a page: its text and its fields together, in the order it was done. It
// goes on after a save, and also knows what AI, a script or an earlier version changed.

import type { EditorView } from '@codemirror/view';
import { useLayoutEffect, useRef, useState } from 'react';
import { frontMatterHead, parseFile, sameValue } from '../core/frontmatter';
import type { Site } from '../core/types';
import { dataOf } from './publish';
import { baseOf, type Draft, draftText, freshDraft, wholeText, withWhole } from './site';

/** The text of the page, between the names of fields. */
export const TEXT = '';
/** Front matter that was typed by hand, which can be more than its fields. */
export const HEAD = '---';
const MOST = 300;
/** Typing goes together until someone stops for a moment. */
const PAUSE_MS = 700;

/** What is different: names of fields, `TEXT`, and `HEAD`. */
export function changed(a: Draft, b: Draft, skip: string[] = [], site?: Pick<Site, 'config'>): string[] {
  const names = a.body === b.body ? [] : [TEXT];
  if (a.original === b.original && a.changes === b.changes && a.raw === b.raw) {
    return names;
  }
  const [before, after] = [dataOf(a), dataOf(b)];
  if (site && a.raw !== b.raw && frontMatterHead(wholeText(a, site)) !== frontMatterHead(wholeText(b, site))) {
    names.push(HEAD);
  }
  return [...names, ...[...new Set([...Object.keys(before), ...Object.keys(after)])].filter((n) => !skip.includes(n) && !sameValue(before[n], after[n]))];
}

/** The page as it was in `to`, as an edit of the file as it is now. `keep`: fields that stay as they are.
 *  `there`: whether an image is in the site already, so that it is not added again.
 *  `whole`: with the front matter exactly as it was written then. */
export function restore(now: Draft, to: Draft, keep: string[], there: (path: string) => boolean, whole?: Pick<Site, 'config'>): Draft {
  const uploads = [...now.uploads, ...to.uploads.filter((u) => !there(u.path) && !now.uploads.some((x) => x.path === u.path))];
  if (whole) {
    return { ...withWhole(now, wholeText(to, whole), whole), uploads };
  }
  const file = parseFile(baseOf(now));
  if (!file.editable) {
    return { ...now, body: to.body, uploads };
  }
  const [current, wanted] = [dataOf(now), dataOf(to)];
  const names = new Set([...Object.keys(file.data), ...Object.keys(wanted), ...keep]);
  const value = (n: string) => (keep.includes(n) ? current[n] : wanted[n]);
  return { ...now, uploads, body: to.body, changes: Object.fromEntries([...names].filter((n) => !sameValue(file.data[n], value(n))).map((n) => [n, value(n)])) };
}

/** A letter more or less, and not something that was pasted, chosen or written by a tool. */
function isTyping(a: Draft, b: Draft, names: string[]): boolean {
  if (names.includes(HEAD)) {
    return Math.abs(baseOf(a).length - baseOf(b).length) <= 2;
  }
  if (names.length !== 1) {
    return false;
  }
  const [from, to] = names[0] === TEXT ? [a.body, b.body] : [dataOf(a)[names[0]] ?? '', dataOf(b)[names[0]] ?? ''];
  const plain = (v: unknown) => typeof v === 'string' || typeof v === 'number';
  return plain(from) && plain(to) && Math.abs(String(from).length - String(to).length) <= 2;
}

/** Change only what is different in the text, so the cursor and the scrolling stay near it.
 *  `follow`: go to where it changed. */
export function replaceText(view: EditorView, text: string, follow = true) {
  const [was, next] = [view.state.doc.toString(), text.replace(/\r\n?/g, '\n')];
  if (was === next) {
    return;
  }
  let from = 0;
  while (from < was.length && was[from] === next[from]) {
    from++;
  }
  let end = 0;
  while (end < Math.min(was.length, next.length) - from && was[was.length - 1 - end] === next[next.length - 1 - end]) {
    end++;
  }
  view.dispatch({ changes: { from, to: was.length - end, insert: next.slice(from, next.length - end) }, ...(follow && { selection: { anchor: next.length - end }, scrollIntoView: true }) });
}

/** Where two texts start to be different. */
function placeOf(a: string, b: string): number {
  let at = 0;
  while (at < a.length && a[at] === b[at]) {
    at++;
  }
  return at;
}

interface Step {
  draft: Draft;
  names: string[];
}
interface Kept {
  past: Step[];
  future: Step[];
  last?: Draft;
  /** What an undo is about to make of it. */
  expected?: Draft;
  /** What was typed in last, and when. */
  typed: string | null;
  at: number;
  /** Where in the text that was. */
  place: number;
  /** To go back to at once: the last save by the person, or how the page was opened. */
  mark?: { draft: Draft; at: Date; saved: boolean };
}

/** `dates`: fields that a save fills in. `apply`: make the page like this. */
export function usePageHistory(site: Site, draft: Draft | undefined, dates: string[], apply: (to: Draft, names: string[]) => void) {
  const kept = useRef<Kept>({ past: [], future: [], typed: null, at: 0, place: 0 });
  const [, redraw] = useState(0);
  const again = () => redraw((n) => n + 1);
  useLayoutEffect(() => {
    const h = kept.current;
    if (!draft || draft === h.last) {
      return;
    }
    const last = h.last;
    h.last = draft;
    if (!last) {
      h.mark = { draft, at: new Date(), saved: false };
      return again();
    }
    const saved = last.original !== draft.original;
    // A save writes the file, and reads back the same in its own words.
    const names = changed(saved ? freshDraft(null, draftText(last, site) ?? last.original) : last, draft, saved ? dates : [], site);
    if (names.length === 0) {
      return;
    }
    const mine = h.expected && changed(h.expected, draft, dates, site).length === 0;
    h.expected = undefined;
    if (mine) {
      return again();
    }
    const typing = !saved && isTyping(last, draft, names);
    const now = Date.now();
    // Quickly after each other in two places is not one thing.
    const kind = names.includes(HEAD) ? HEAD : names[0];
    const place = kind === TEXT ? placeOf(last.body, draft.body) : kind === HEAD ? placeOf(baseOf(last), baseOf(draft)) : 0;
    const elsewhere = Math.abs(place - h.place) > 3;
    h.place = place;
    if (!typing || elsewhere || h.typed !== kind || now - h.at > PAUSE_MS || h.past.length === 0) {
      h.past = [...h.past, { draft: last, names }].slice(-MOST);
    } else {
      const step = h.past.at(-1)!;
      step.names = [...new Set([...step.names, ...names])];
    }
    h.typed = typing ? kind : null;
    h.at = now;
    h.future = [];
    again();
  });
  const go = (step: Step | undefined, back: 'past' | 'future') => {
    const h = kept.current;
    if (!step || !h.last) {
      return;
    }
    h[back].push({ draft: h.last, names: step.names });
    h.expected = step.draft;
    h.typed = null;
    apply(step.draft, step.names);
    again();
  };
  const { past, future, mark, last } = kept.current;
  return {
    undoes: past.at(-1)?.names,
    redoes: future.at(-1)?.names,
    undo: () => go(kept.current.past.pop(), 'future'),
    redo: () => go(kept.current.future.pop(), 'past'),
    mark,
    /** Only asked for when the menu with it is drawn. */
    isAtMark: () => !mark || !last || changed(last, mark.draft, dates, site).length === 0,
    setMark: (at: Draft) => {
      kept.current.mark = { draft: at, at: new Date(), saved: true };
      again();
    },
    /** One step as well, so it can be undone. */
    toMark: () => {
      const h = kept.current;
      const names = h.last && h.mark ? changed(h.last, h.mark.draft, dates, site) : [];
      if (names.length > 0) {
        h.future = [];
        go({ draft: h.mark!.draft, names }, 'past');
      }
    },
  };
}
