// A change by the AI tool in the text itself: a box under the passage asks what should happen,
// the answer takes its place with the differences marked, and then it is kept or undone.

import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { Check, RotateCcw, Sparkles, Undo2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { changePrompt, changeSoFar, readChange } from '../core/ai';
import { compareWords } from '../core/diff';
import type { Site } from '../core/types';
import { followAi } from './api';
import { LINE_MARK } from './formatting';
import { Said } from './Said';

let count = 0;
interface Work {
  /** Another one for every time the box is opened. */
  id: number;
  from: number;
  to: number;
  /** The passage as it was. Empty when something new is asked for. */
  original: string;
  /** With an answer in the text: what is different, for the marks. */
  steps: ReturnType<typeof compareWords> | null;
  /** What was asked for already: it starts with that. */
  wish?: string;
  /** Where the box is drawn. */
  dom: HTMLElement;
}

class Box extends WidgetType {
  constructor(readonly dom: HTMLElement) {
    super();
  }
  eq(other: Box) {
    return other.dom === this.dom;
  }
  toDOM() {
    return this.dom;
  }
  ignoreEvent() {
    return true;
  }
}
class Gone extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: Gone) {
    return other.text === this.text;
  }
  toDOM() {
    const el = document.createElement('del');
    el.className = 'cm-gone';
    el.textContent = this.text;
    return el;
  }
}

const put = StateEffect.define<Work | null>();
/** The passage that is worked on. An edit in it by the person ends that; one elsewhere moves it. */
export const inlineAi = StateField.define<Work | null>({
  create: () => null,
  update(now, tr) {
    for (const e of tr.effects) {
      if (e.is(put)) {
        return e.value;
      }
    }
    if (!now || !tr.docChanged) {
      return now;
    }
    return tr.changes.touchesRange(now.from, now.to) ? null : { ...now, from: tr.changes.mapPos(now.from, 1), to: tr.changes.mapPos(now.to, 1) };
  },
  provide: (field) =>
    EditorView.decorations.compute([field, 'doc'], (state) => {
      const now = state.field(field);
      if (!now) {
        return Decoration.none;
      }
      const marks = [Decoration.widget({ widget: new Box(now.dom), block: true, side: 1 }).range(state.doc.lineAt(now.to).to)];
      let at = now.from;
      for (const { sign, text } of now.steps ?? []) {
        if (sign === '-') {
          marks.push(Decoration.widget({ widget: new Gone(text), side: -1 }).range(at));
          continue;
        }
        if (sign === '+' && text) {
          marks.push(Decoration.mark({ class: 'cm-came' }).range(at, at + text.length));
        }
        at += text.length;
      }
      if (!now.steps && now.from < now.to) {
        marks.push(Decoration.mark({ class: 'cm-found' }).range(now.from, now.to));
      }
      return Decoration.set(marks, true);
    }),
});

/** Open the box for a passage, without the empty space around it. */
export function changeWithAi(view: EditorView, range: { from: number; to: number }, wish = '') {
  if (view.state.readOnly) {
    return;
  }
  const { doc } = view.state;
  const line = doc.lineAt(range.from);
  // The mark of a list, a quote or a heading stays out of it: a tool easily forgets it. Of more
  // lines together all marks go along, as those can be what should change.
  const mark = range.to <= line.to ? (LINE_MARK.exec(line.text)?.[0].length ?? 0) : 0;
  const start = Math.min(range.to, Math.max(range.from, line.from + mark));
  const text = doc.sliceString(start, range.to);
  const original = text.trim();
  const from = original ? start + text.length - text.trimStart().length : range.to;
  view.dispatch({ effects: put.of({ id: ++count, from, to: from + original.length, original, steps: null, wish, dom: Object.assign(document.createElement('div'), { className: 'ai-inline' }) }) });
}

const QUICK = [
  ['Fix spelling and grammar', 'Fix the spelling and grammar. Change nothing else.'],
  ['Rewrite', 'Rewrite this in another way, so that it reads better. Keep what it says, and the voice of the writer.'],
  ['Make shorter', 'Say the same in fewer words.'],
  ['Make clearer', 'Make this easier to read: simple words, and short sentences.'],
  ['Sound more human', 'Make this read as if a person says it: plain words, no stock phrases, no inflated words, no neat lists of three, and sentences of different lengths. Keep the facts, and do not make up new ones.'],
] as const;
const TONES = ['Friendly', 'Professional', 'Confident', 'Casual', 'Direct', 'Enthusiastic', 'Diplomatic'];

export function InlineAi({ view, work, site, title }: { view: EditorView; work: Work; site: Site; title: string }) {
  const [typed, setTyped] = useState(work.wish ?? '');
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** Something new, as far as it is written. It goes in the text when it is whole. */
  const [soFar, setSoFar] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const run = useRef(0);
  const done = !!work.steps;
  useEffect(() => () => void run.current++, []);
  useEffect(() => {
    // The editor puts the box in the page in its own time.
    const frame = requestAnimationFrame(() => {
      (done ? keep : input).current?.focus({ preventScroll: true });
      work.dom.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [done, work.dom]);
  useLayoutEffect(() => view.requestMeasure());
  /** Below what is being written. It stays in sight, until the person scrolls. */
  const end = useRef<HTMLParagraphElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (!busy) {
      return;
    }
    follow.current = true;
    const stop = () => void (follow.current = false);
    window.addEventListener('wheel', stop, { passive: true });
    return () => window.removeEventListener('wheel', stop);
  }, [busy]);
  useEffect(() => {
    if (!soFar || !follow.current) {
      return;
    }
    const frame = requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [soFar]);

  const now = () => view.state.field(inlineAi);
  const close = () => {
    run.current++;
    view.dispatch({ effects: put.of(null) });
    view.focus();
  };
  const restore = () => {
    const at = now();
    if (at?.steps) {
      const { from, to, original } = at;
      view.dispatch({ changes: { from, to, insert: original }, effects: put.of({ ...at, to: from + original.length, steps: null }), userEvent: 'input.ai' });
    }
  };
  const ask = async (wish: string) => {
    const instruction = wish.trim();
    if (!instruction || busy) {
      return;
    }
    restore();
    const start = now();
    if (!start) {
      return;
    }
    const mine = ++run.current;
    setAsked(instruction);
    setBusy(true);
    setProblem('');
    setSoFar('');
    try {
      const { doc } = view.state;
      const { text } = await followAi(site, changePrompt({ title, before: doc.sliceString(0, start.from), part: start.original, after: doc.sliceString(start.to), instruction }), (said) => run.current === mine && !start.original && setSoFar(changeSoFar(said)));
      const at = now();
      if (run.current !== mine || !at) {
        return;
      }
      const given = readChange(text);
      // It can also give the mark that is in front of it already.
      const line = view.state.doc.lineAt(at.from);
      const mark = at.original && !LINE_MARK.test(at.original) && LINE_MARK.test(line.text) && at.from > line.from ? LINE_MARK.exec(line.text)![0].trimStart() : '';
      const answer = mark && given?.startsWith(mark) ? given.slice(mark.length) : given;
      if (answer === null) {
        setProblem('The tool gave no usable answer. Try again.');
      } else if (answer === at.original) {
        setProblem('The tool would leave this as it is.');
      } else {
        view.dispatch({
          changes: { from: at.from, to: at.to, insert: answer },
          effects: put.of({ ...at, to: at.from + answer.length, steps: compareWords(at.original, answer) }),
          userEvent: 'input.ai',
        });
      }
    } catch (e) {
      if (run.current === mine) {
        setProblem((e as Error).message);
      }
    } finally {
      if (run.current === mine) {
        setBusy(false);
      }
    }
  };

  useEffect(() => {
    if (work.wish) {
      void ask(work.wish);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div role="group" aria-label="Change with AI" onKeyDown={(e) => {
      if (e.key === 'Escape' && !done) {
        e.preventDefault();
        close();
      }
    }}>
      {done && !busy ? (
        <div className="row wrap">
          <button ref={keep} type="button" className="button primary" onClick={close}><Check size={14} /> Keep</button>
          <button type="button" className="button" onClick={() => (restore(), close())}><Undo2 size={14} /> Undo</button>
          <button type="button" className="button" onClick={() => void ask(asked)}><RotateCcw size={14} /> Try again</button>
          <span className="hint">{asked}</span>
        </div>
      ) : (
        <>
          <form className="row" onSubmit={(e) => (e.preventDefault(), void ask(typed))}>
            <Sparkles size={16} aria-hidden />
            <input ref={input} aria-label="What should change?" placeholder={work.original ? 'What should change?' : 'What should be written here?'} value={busy ? asked : typed} readOnly={busy} onChange={(e) => setTyped(e.target.value)} />
            {!busy && <button className="button primary" disabled={!typed.trim()}>{work.original ? 'Change' : 'Write'}</button>}
            <button type="button" className={busy ? 'button' : 'ghost'} aria-label={busy ? undefined : 'Close'} onClick={close}>{busy ? 'Stop' : <X size={16} />}</button>
          </form>
          {busy && soFar && <Said className="ai-writing" text={soFar} />}
          {busy ? <p ref={end} className="hint" role="status">{soFar ? 'Writing…' : 'Working…'}</p> : work.original && (
            <div className="row wrap">{QUICK.map(([name, wish]) => <button key={name} type="button" className="button" onClick={() => void ask(wish)}>{name}</button>)}
              <select aria-label="Tone" value="" onChange={(e) => void ask(`Make the tone more ${e.target.value.toLowerCase()}. Keep what it says.`)}>
                <option value="" disabled hidden>Change the tone…</option>
                {TONES.map((tone) => <option key={tone}>{tone}</option>)}
              </select>
            </div>
          )}
          {problem && <p className="notice bad" role="alert">{problem}</p>}
        </>
      )}
    </div>,
    work.dom,
  );
}
