// What people say about one place in a changed file: the conversations, and a box to start or answer one.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import type { Lines } from '../core/readable';
import type { Remark } from '../core/review';

/** Where something is, in the version before and the one after. */
export interface Spot {
  before?: Lines;
  after?: Lines;
}
export interface Talk {
  remarks: Remark[];
  show: (remark: Remark) => ReactNode;
  /** Absent when nothing can be said, such as when the review is closed. */
  onSay?: (said: { text: string } & ({ answers: number } | { line: number; side: 'before' | 'after' })) => Promise<void>;
}

export interface Conversation {
  first: Remark;
  rest: Remark[];
}
/** What was said, each with its answers. An answer to something that is gone stands by itself. */
export function conversations(remarks: Remark[]): Conversation[] {
  const ids = new Set(remarks.map((r) => r.id).filter((id) => id !== undefined));
  const isAnswer = (r: Remark) => r.answers !== undefined && ids.has(r.answers);
  return remarks.filter((r) => !isAnswer(r)).map((first) => ({ first, rest: remarks.filter((r) => isAnswer(r) && r.answers === first.id) }));
}
export const isAt = ({ first }: Conversation, spot: Spot) => {
  const lines = spot[first.side ?? 'after'];
  return !!lines && !!first.line && first.line >= lines[0] && first.line <= lines[1];
};

function Box({ label, action, onSend, onClose }: { label: string; action: string; onSend: (text: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);
  const send = async () => {
    setBusy(true);
    setError('');
    try {
      await onSend(text);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="stack tight" onSubmit={(e) => (e.preventDefault(), void send())}>
      <textarea ref={box} rows={3} aria-label={label} placeholder={label} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) {
          e.preventDefault();
          void send();
        } else if (e.key === 'Escape' && !text.trim()) {
          e.stopPropagation();
          onClose();
        }
      }} />
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="row">
        <button className="button primary" disabled={busy || !text.trim()}>{busy ? 'Sending…' : action}</button>
        <button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

export function Thread({ of: { first, rest }, talk }: { of: Conversation; talk: Talk }) {
  const [open, setOpen] = useState(false);
  const { onSay } = talk;
  return (
    <div className="thread" role="group" aria-label={`What ${first.by || 'someone'} said`}>
      {[first, ...rest].map((r, i) => <div key={r.id ?? i}>{talk.show(r)}</div>)}
      {onSay && first.id !== undefined && (open
        ? <Box label="Your answer to this" action="Answer" onClose={() => setOpen(false)} onSend={(text) => onSay({ text, answers: first.id! })} />
        : <div><button type="button" className="link" onClick={() => setOpen(true)}>Answer</button></div>)}
    </div>
  );
}

/** The conversations about one place, and a button to start one. `line`: what GitHub puts it at. */
export function LineTalk({ talk, found, line, side, name }: { talk: Talk; found: Conversation[]; line: number; side: 'before' | 'after'; name?: string }) {
  const [open, setOpen] = useState(false);
  const { onSay } = talk;
  if (!onSay && found.length === 0) {
    return null;
  }
  return (
    <div className={`line-talk${open || found.length > 0 ? ' busy' : ''}`}>
      {found.map((c, i) => <Thread key={c.first.id ?? i} of={c} talk={talk} />)}
      {onSay && (open
        ? <Box label="What do you want to say about this?" action="Comment" onClose={() => setOpen(false)} onSend={(text) => onSay({ text, line, side })} />
        : <button type="button" className="link say" aria-label={name} title={name ?? 'Say something about this part'} onClick={() => setOpen(true)}><MessageSquarePlus size={14} aria-hidden /> {!name && 'Comment'}</button>)}
    </div>
  );
}
