// The AI tool looks at the whole text, when someone asks for it: mistakes, tone, and what sounds
// like AI. What it finds gets the same marks in the text as the corrections.

import type { EditorView } from '@codemirror/view';
import { Bot, MessageCircle, SpellCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { placeFindings, readReview, REVIEWED, type ReviewKind, reviewPrompt } from '../core/ai';
import type { Site } from '../core/types';
import { askAi } from './api';
import { showFromAi } from './proof';
import { proseOf } from './prose';

const KINDS = [
  { kind: 'proof', name: 'Proofread', Icon: SpellCheck, busy: 'Reading for mistakes…' },
  { kind: 'tone', name: 'Tone', Icon: MessageCircle, busy: 'Listening to the tone…' },
  { kind: 'human', name: 'Sounds like AI?', Icon: Bot, busy: 'Looking for what sounds like AI…' },
] as const satisfies Array<{ kind: ReviewKind; name: string; Icon: unknown; busy: string }>;

interface Done {
  kind: ReviewKind;
  summary: string;
  count: number;
  /** What it quoted, but is not in the text like that. */
  missed: number;
  /** Only the first part was looked at. */
  cut: boolean;
}

/** Kept by the page and not by the panel, which goes away when someone looks at the details. */
export function useTextReview(site: Site, title: () => string, view: () => EditorView | null) {
  const [busy, setBusy] = useState<ReviewKind | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [problem, setProblem] = useState('');
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);
  const stop = () => {
    work.current?.abort();
    setBusy(null);
  };
  const ask = async (kind: ReviewKind) => {
    const text = view();
    if (!text) {
      return;
    }
    const body = text.state.doc.toString();
    setDone(null);
    setProblem('');
    showFromAi(text, []);
    if (!body.trim()) {
      return setProblem('There is no text yet.');
    }
    work.current?.abort();
    const { signal } = (work.current = new AbortController());
    setBusy(kind);
    try {
      const answer = readReview((await askAi(site, reviewPrompt(kind, title(), body), true, signal)).text);
      // The text can have changed, or be another editor by now.
      const now = view();
      if (signal.aborted || !now) {
        return;
      }
      if (!answer) {
        return setProblem('The tool gave no usable answer. Try again.');
      }
      const after = now.state.doc.toString();
      const placed = placeFindings(after, answer.findings, proseOf(after).skip);
      showFromAi(now, placed.map(({ from, to, better, why }) => ({
        from, to, level: kind === 'proof' ? 'mistake' : 'style', word: false, ai: true, message: why || 'This can be better.',
        suggestions: [better ? { how: 'replace', text: better } : { how: 'remove', text: '' }],
      })));
      setDone({ kind, summary: answer.summary, count: placed.length, missed: answer.findings.length - placed.length, cut: body.length > REVIEWED });
    } catch (e) {
      if (!signal.aborted) {
        setProblem((e as Error).message);
      }
    } finally {
      if (work.current?.signal === signal && !signal.aborted) {
        setBusy(null);
      }
    }
  };
  return { busy, done, problem, ask, stop };
}

export function TextReview({ review: { busy, done, problem, ask, stop } }: { review: ReturnType<typeof useTextReview> }) {
  return (
    <section className="stack tight text-review" aria-label="Look at the text with AI">
      <h3>Look at the text with AI</h3>
      <div className="row wrap">
        {KINDS.map(({ kind, name, Icon }) => <button key={kind} className="button" disabled={!!busy} aria-pressed={done?.kind === kind} onClick={() => void ask(kind)}><Icon size={15} aria-hidden /> {name}</button>)}
      </div>
      <div role="status">
        {busy && <p className="row"><span className="grow hint">{KINDS.find((k) => k.kind === busy)!.busy} This can take a minute.</span><button className="button" onClick={stop}>Stop</button></p>}
        {done && (
          <div className="stack tight">
            {done.summary && <p>{done.summary}</p>}
            <p className="hint">{done.count > 0 ? `Found ${done.count} ${done.count === 1 ? 'suggestion' : 'suggestions'}, marked in the text and listed under Corrections.` : done.missed === 0 && 'There is nothing to change.'}{done.missed > 0 && ` ${done.missed} could not be placed in the text, so ${done.missed === 1 ? 'it is' : 'they are'} left out.`}{done.cut && ' The page is long, so only the first part was looked at.'}</p>
            {done.kind === 'human' && <p className="hint">This is about how it reads. Nobody can tell for sure from a text who wrote it.</p>}
          </div>
        )}
      </div>
      {!busy && !done && !problem && <p className="hint">Your text goes to your AI tool when you click one of these. Nothing changes until you choose a suggestion.</p>}
      {problem && <p className="notice bad" role="alert">{problem}</p>}
    </section>
  );
}
