// Corrections in the text while someone writes: a line under what may be wrong, and a card with
// what it can be instead. What is found comes from `proofWorker.ts`.

import { type Compartment, type EditorState, type Extension, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, hoverTooltip, keymap, showTooltip, type Tooltip, ViewPlugin } from '@codemirror/view';
import { useSyncExternalStore } from 'react';
import { type English, ignoreKey, isEnglish, type Issue, sentenceAt, type Suggestion, type Words, type WordsChange } from '../core/proof';
import { getWords, saveWords } from './api';
import { offerInMenu } from './menu';
import { proseOf } from './prose';
import type { ProofAnswer, ProofQuestion } from './proofWorker';

// The checker. It takes some memory, so it is only there while a text is open that uses it.

let worker: Worker | null = null;
let count = 0;
const waiting = new Map<number, { done: (issues: Issue[]) => void; failed: (e: Error) => void }>();
let users = 0;
let leaving: ReturnType<typeof setTimeout> | undefined;

function stop(why: string) {
  worker?.terminate();
  worker = null;
  waiting.forEach(({ failed }) => failed(new Error(why)));
  waiting.clear();
}
function start(): Worker {
  const next = new Worker(new URL('./proofWorker.ts', import.meta.url), { type: 'module' });
  next.onmessage = ({ data }: MessageEvent<ProofAnswer>) => {
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) {
      asked?.failed(new Error(data.error));
    } else {
      asked?.done(data.issues);
    }
  };
  next.onerror = (e) => stop(e.message || 'The checker stopped.');
  return next;
}
const ask = (question: Omit<ProofQuestion, 'id'>) =>
  new Promise<Issue[]>((done, failed) => {
    const id = ++count;
    waiting.set(id, { done, failed });
    (worker ??= start()).postMessage({ id, ...question } satisfies ProofQuestion);
  });
function use(): () => void {
  users++;
  clearTimeout(leaving);
  return () => {
    if (--users === 0) {
      // Going to another page is not a reason to start again.
      leaving = setTimeout(() => stop('Not used any more.'), 30_000);
    }
  };
}

// The words of this person.

const NONE: Words = { words: [], ignored: [] };
let words: Words | null = null;
let asked = false;
const watching = new Set<() => void>();
const tell = (next: Words) => {
  words = next;
  watching.forEach((f) => f());
};
/** Null until they are known. */
export function useWords(): Words | null {
  return useSyncExternalStore((f) => {
    watching.add(f);
    if (!asked) {
      asked = true;
      // Without them there are only more corrections than needed.
      getWords().then(tell, () => tell(NONE));
    }
    return () => void watching.delete(f);
  }, () => words);
}
export const teach = (change: WordsChange): Promise<void> => saveWords(change).then(tell);

// In the text.

export interface Proof {
  /** `off`: not looked at, or not yet. `other`: not in English. What the AI tool found is there with any of them. */
  status: 'off' | 'ready' | 'other' | 'failed';
  issues: Issue[];
}
/** Whether the card gets the focus, as with the keyboard. With a step it goes to the button for the same step. */
type Keys = boolean | Step;
/** To the next one, or to the one before. */
type Step = 1 | -1;
interface Shown extends Proof {
  /** The one with its card open. */
  open: { issue: Issue; keys: Keys } | null;
  /** While a word is typed it is not wrong yet. */
  typing: boolean;
}
const put = StateEffect.define<Proof>();
/** What the AI tool found, in place of what it found before. */
const putAi = StateEffect.define<Issue[]>();
const openCard = StateEffect.define<Shown['open']>();
const drop = StateEffect.define<(issue: Issue) => boolean>();

const sorted = (issues: Issue[]) => issues.sort((a, b) => a.from - b.from || a.to - b.to);
const proofField = StateField.define<Shown>({
  create: () => ({ status: 'off', issues: [], open: null, typing: false }),
  update(now, tr) {
    let next = now;
    if (tr.docChanged) {
      const issues = now.issues.flatMap((issue) => {
        const [from, to] = [tr.changes.mapPos(issue.from, 1), tr.changes.mapPos(issue.to, -1)];
        return tr.changes.touchesRange(issue.from, issue.to) || from >= to ? [] : [{ ...issue, from, to }];
      });
      next = { ...now, issues, open: null, typing: tr.isUserEvent('input.type') || tr.isUserEvent('delete') };
    } else if (tr.selection && (now.typing || now.open)) {
      next = { ...now, open: null, typing: false };
    }
    for (const e of tr.effects) {
      if (e.is(put)) {
        next = { ...next, ...e.value, issues: sorted([...e.value.issues, ...next.issues.filter((i) => i.ai)]), open: null };
      } else if (e.is(putAi)) {
        next = { ...next, issues: sorted([...next.issues.filter((i) => !i.ai), ...e.value]), open: null };
      } else if (e.is(openCard)) {
        next = { ...next, open: e.value };
      } else if (e.is(drop)) {
        next = { ...next, issues: next.issues.filter((i) => !e.value(i)), open: null };
      }
    }
    return next;
  },
  provide: (field) => [
    EditorView.decorations.compute([field, 'selection'], (state) => {
      const { issues, typing, open } = state.field(field);
      const { head } = state.selection.main;
      return Decoration.set(
        issues.filter((i) => !(typing && head >= i.from && head <= i.to)).map((i) => Decoration.mark({ class: `cm-proof ${i.level}${open?.issue === i ? ' open' : ''}` }).range(i.from, i.to)),
        true,
      );
    }),
    showTooltip.compute([field], (state) => {
      const { open } = state.field(field);
      return open && cardFor(open.issue, open.keys);
    }),
  ],
});
/** What was found in the text, if it is looked at. */
export const proofIn = (state: EditorState): Proof | null => state.field(proofField, false) ?? null;

const issueAt = (state: EditorState, pos: number) => {
  const there = (proofIn(state)?.issues ?? []).filter((i) => pos >= i.from && pos <= i.to);
  // The smallest: a sentence that is too long can have a wrong word in it.
  return there.sort((a, b) => a.to - a.from - (b.to - b.from))[0] as Issue | undefined;
};

function correct(view: EditorView, issue: Issue, { how, text }: Suggestion) {
  const from = how === 'after' ? issue.to : issue.from;
  view.dispatch({ changes: { from, to: issue.to, insert: how === 'remove' ? '' : text }, selection: { anchor: from + (how === 'remove' ? 0 : text.length) }, userEvent: 'input.proof' });
  view.focus();
}
const labelOf = (state: EditorState, issue: Issue, { how, text }: Suggestion) => {
  const quoted = (t: string) => (t.trim() ? `“${t}”` : 'the space');
  return how === 'remove' ? `Remove ${quoted(state.sliceDoc(issue.from, issue.to))}` : how === 'after' ? `Add ${quoted(text)}` : text.trim() ? text : 'Replace with a space';
};

export function showIssue(view: EditorView, issue: Issue, keys: Keys = false) {
  view.dispatch({ selection: { anchor: issue.from }, effects: [EditorView.scrollIntoView(issue.from, { y: 'center' }), openCard.of({ issue, keys })] });
  if (!keys) {
    view.focus();
  }
}
/** To the one after or before this one, and around at the end. */
function step(view: EditorView, issue: Issue, by: Step, keys: Keys) {
  const { issues } = view.state.field(proofField);
  const next = issues.at((issues.indexOf(issue) + by) % issues.length);
  if (next) {
    showIssue(view, next, keys);
  }
}
/** The same from the one that is open, or else from the cursor. */
export function nextIssue(view: EditorView, by: Step = 1): boolean {
  const { issues = [], open = null } = view.state.field(proofField, false) ?? {};
  if (open) {
    step(view, open.issue, by, true);
    return true;
  }
  const { head } = view.state.selection.main;
  const next = by === 1 ? (issues.find((i) => i.from >= head) ?? issues[0]) : (issues.findLast((i) => i.from < head) ?? issues.at(-1));
  if (next) {
    showIssue(view, next, true);
  }
  return !!next;
}

export interface ProofHost {
  /** Have the AI tool change a passage. Absent when there is no tool. */
  onAi: () => ((view: EditorView, range: { from: number; to: number }) => void) | undefined;
  onError: (message: string) => void;
}
const host = StateField.define<ProofHost | null>({ create: () => null, update: (now) => now });

/** Never mark this word again. */
function learnWord(view: EditorView, issue: Issue) {
  const word = view.state.sliceDoc(issue.from, issue.to);
  learn(view, { add: word }, (i) => i.word && view.state.sliceDoc(i.from, i.to) === word);
}
/** Say this no more about this sentence. */
const ignore = (view: EditorView, issue: Issue) => {
  const same = (i: Issue) => i.from === issue.from && i.to === issue.to && i.message === issue.message;
  if (issue.ai) {
    // It only says it again when someone asks again.
    view.dispatch({ effects: drop.of(same) });
    view.focus();
    return;
  }
  learn(view, { ignore: ignoreKey(view.state.doc.toString(), issue) }, same);
};
function learn(view: EditorView, change: WordsChange, gone: (i: Issue) => boolean) {
  view.dispatch({ effects: drop.of(gone) });
  view.focus();
  teach(change).catch((e: Error) => view.state.field(host, false)?.onError(e.message));
}

function cardFor(issue: Issue, keys: Keys): Tooltip {
  return {
    pos: issue.from,
    end: issue.to,
    create(view) {
      const make = <K extends keyof HTMLElementTagNameMap>(name: K, className: string, ...inside: Array<Node | string>) => {
        const el = document.createElement(name);
        el.className = className;
        el.append(...inside);
        return el;
      };
      const button = (label: string, className: string, run: () => void) => {
        const el = make('button', className, label);
        el.type = 'button';
        el.addEventListener('click', run);
        return el;
      };
      const dom = make('div', `cm-proof-card ${issue.level}`, make('p', '', issue.message));
      dom.setAttribute('role', 'group');
      dom.setAttribute('aria-label', 'Correction');
      if (!view.state.readOnly) {
        if (issue.suggestions.length > 0) {
          dom.append(make('div', 'row wrap', ...issue.suggestions.slice(0, 4).map((s) => button(labelOf(view.state, issue, s), 'button', () => correct(view, issue, s)))));
        }
        const more = make('div', 'row wrap');
        const ai = view.state.field(host)?.onAi();
        if (ai) {
          // Of one word there is nothing to rewrite.
          more.append(button('Change with AI', 'link', () => (view.dispatch({ effects: openCard.of(null) }), ai(view, sentenceAt(view.state.doc.toString(), issue)))));
        }
        if (issue.word) {
          more.append(button('Add to my words', 'link', () => learnWord(view, issue)));
        }
        more.append(button('Ignore', 'link', () => ignore(view, issue)));
        dom.append(more);
      }
      const { issues } = view.state.field(proofField);
      const go: Partial<Record<Step, HTMLButtonElement>> = {};
      if (issues.length > 1) {
        const arrow = (by: Step, face: string, label: string, key: string) => {
          const el = button(face, 'ghost', () => step(view, issue, by, by));
          el.setAttribute('aria-label', label);
          el.title = `${label} (${key})`;
          go[by] = el;
          return el;
        };
        dom.append(make('div', 'row cm-proof-steps', arrow(-1, '‹', 'Previous correction', 'Shift+F8'), make('span', 'hint', `${issues.indexOf(issue) + 1} of ${issues.length}`), arrow(1, '›', 'Next correction', 'F8')));
      }
      // The text keeps its cursor.
      dom.addEventListener('mousedown', (e) => e.preventDefault());
      dom.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          e.preventDefault();
          view.dispatch({ effects: openCard.of(null) });
          view.focus();
        } else if (e.key === 'F8') {
          e.preventDefault();
          step(view, issue, e.shiftKey ? -1 : 1, true);
        }
      });
      return { dom, mount: () => keys && ((keys !== true && go[keys]) || dom.querySelector('button'))?.focus({ preventScroll: true }) };
    },
  };
}

const hover = hoverTooltip((view, pos) => {
  const issue = issueAt(view.state, pos);
  return issue && view.state.field(proofField).open?.issue !== issue ? cardFor(issue, false) : null;
}, { hideOnChange: true });

const events = EditorView.domEventObservers({
  click(e, view) {
    const { main } = view.state.selection;
    // A click below the text puts the cursor in the last line, maybe in a marked word: that is not a click on it.
    const onMark = !!view.dom.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest('.cm-proof');
    const issue = onMark && main.empty && e.detail === 1 ? issueAt(view.state, main.head) : undefined;
    if (issue) {
      view.dispatch({ effects: openCard.of({ issue, keys: false }) });
    }
  },
  contextmenu(e, view) {
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    const issue = pos === null || view.state.readOnly ? undefined : issueAt(view.state, pos);
    if (!issue) {
      return;
    }
    issue.suggestions.slice(0, 3).forEach((s) => offerInMenu(s.text.length > 50 ? 'Use the suggestion' : labelOf(view.state, issue, s), () => correct(view, issue, s)));
    if (issue.word) {
      offerInMenu('Add to my words', () => learnWord(view, issue));
    }
    offerInMenu('Ignore this correction', () => ignore(view, issue));
  },
});
/** A click anywhere else closes the card, also outside the text and where the cursor stays the same. */
const clickAway = ViewPlugin.define((view) => {
  const page = view.dom.ownerDocument;
  const close = (e: Event) => {
    // The button to the next one has to know which one is open.
    if (view.state.field(proofField).open && !(e.target as Element | null)?.closest?.('.cm-proof-card, .next-correction')) {
      view.dispatch({ effects: openCard.of(null) });
    }
  };
  page.addEventListener('pointerdown', close, true);
  return { destroy: () => page.removeEventListener('pointerdown', close, true) };
});
const keys = keymap.of([
  { key: 'F8', run: (view) => nextIssue(view), shift: (view) => nextIssue(view, -1) },
  { key: 'Escape', run: (view) => !!view.state.field(proofField).open && (view.dispatch({ effects: openCard.of(null) }), true) },
]);

export interface ProofOptions {
  english: English;
  /** Also what is not wrong, but can be better. */
  style: boolean;
  words: Words;
  /** What the settings of the site say about the page. */
  language?: string;
}

/** Look at the text now, and a moment after each change. */
const looking = ({ english, style, words: { words: known, ignored }, language }: ProofOptions) =>
  ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout>;
    let gone = false;
    const release = use();
    const silent = new Set(ignored);
    const look = async () => {
      const { doc } = view.state;
      const body = doc.toString();
      const { text, skip } = proseOf(body);
      let found: Proof;
      if (!isEnglish(language, skip.reduceRight((t, s) => `${t.slice(0, s.from)} ${t.slice(s.to)}`, body))) {
        found = { status: 'other', issues: [] };
      } else {
        try {
          const issues = await ask({ text, english, words: known });
          found = {
            status: 'ready',
            issues: issues
              .filter((i) => i.from < i.to && i.to <= body.length && (style || i.level === 'mistake') && !skip.some((s) => i.from >= s.from && i.to <= s.to) && !silent.has(ignoreKey(body, i)))
              .sort((a, b) => a.from - b.from),
          };
        } catch {
          found = { status: 'failed', issues: [] };
        }
      }
      // After a change there is a newer look on its way.
      if (!gone && view.state.doc === doc) {
        view.dispatch({ effects: put.of(found) });
      }
    };
    const plan = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void look(), ms);
    };
    plan(200);
    return {
      update: (u) => u.docChanged && plan(500),
      destroy() {
        gone = true;
        clearTimeout(timer);
        release();
      },
    };
  });

/** The marks and the card. `looking` puts something in it, and so can the AI tool. */
export const proofMarks = (about: ProofHost): Extension => [proofField, host.init(() => about), hover, events, clickAway, keys];
export const proofread = (view: EditorView, at: Compartment, options: ProofOptions | null) =>
  view.dispatch({ effects: options ? at.reconfigure(looking(options)) : [at.reconfigure([]), put.of({ status: 'off', issues: [] })] });
/** Show what the AI tool found, or nothing any more. */
export const showFromAi = (view: EditorView, issues: Issue[]) => view.dispatch({ effects: putAi.of(issues) });
