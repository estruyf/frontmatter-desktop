// Tell what does not work, or what is missing. It can be opened from every screen, so it is
// next to the app and not in one of them.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type FeedbackKind, feedbackUrl } from '../core/feedback';

interface Asked {
  /** Another one every time it is opened. */
  id: number;
  kind: FeedbackKind;
  text: string;
}
let asked: Asked | null = null;
let opened = 0;
const watching = new Set<() => void>();
const set = (next: Asked | null) => {
  asked = next;
  watching.forEach((f) => f());
};

/** `problem`: what the app itself said, to begin with. */
export const openFeedback = (problem = '') => set({ id: ++opened, kind: 'bug', text: problem && `\n\nThe app said: ${problem}` });

declare global {
  interface Window {
    /** For the menu of the app: false when something else is open, which has to be closed first. */
    frontMatterFeedback?: () => boolean;
  }
}

const KINDS: Array<[FeedbackKind, string, string]> = [
  ['bug', 'Something does not work', 'What did you do, and what happened?'],
  ['idea', 'I have an idea', 'What would you like to do?'],
];

function FeedbackDialog({ start, version, onClose }: { start: Asked; version: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [kind, setKind] = useState(start.kind);
  const [text, setText] = useState(start.text);
  useEffect(() => {
    ref.current?.showModal();
    area.current?.focus();
    area.current?.setSelectionRange(0, 0);
  }, []);
  const url = feedbackUrl(kind, text, version);
  return (
    <dialog ref={ref} aria-label="Give feedback" onClose={onClose}>
      <form method="dialog">
        <h2>Give feedback</h2>
        <fieldset className="plain">
          <legend className="visually-hidden">What is it about?</legend>
          <div className="row wrap">
            {KINDS.map(([id, label]) => <label key={id} className="row"><input type="radio" name="feedback" checked={kind === id} onChange={() => setKind(id)} /> {label}</label>)}
          </div>
        </fieldset>
        <label className="field">
          {KINDS.find(([id]) => id === kind)![2]}
          <textarea ref={area} rows={7} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="hint">You read it over and send it on GitHub, where you need an account. Everyone can read it there. This is added: {version}.</p>
        {!url && <p className="notice bad" role="alert">This is too long to take along. Make it shorter, and add the rest on GitHub.</p>}
        <div className="row end">
          <button className="button">Cancel</button>
          {url && <a className="button primary" href={url} target="_blank" rel="noreferrer" onClick={() => ref.current?.close()}>Continue on GitHub</a>}
        </div>
      </form>
    </dialog>
  );
}

export function Feedback({ version }: { version: string }) {
  const start = useSyncExternalStore((f) => (watching.add(f), () => void watching.delete(f)), () => asked);
  useEffect(() => {
    window.frontMatterFeedback = () => {
      if (document.querySelector('dialog[open]')) {
        return false;
      }
      openFeedback();
      return true;
    };
  }, []);
  // A dialog says a moment later that it was closed. By then the next one can be open, which has to stay.
  return start && <FeedbackDialog key={start.id} start={start} version={version} onClose={() => asked === start && set(null)} />;
}
