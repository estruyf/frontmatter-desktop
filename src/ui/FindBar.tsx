// Find and replace in the text of the page that is open.

import type { EditorView } from '@codemirror/view';
import { ArrowDown, ArrowUp, CaseSensitive, Files, WholeWord, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Wanted } from '../core/findText';
import { finding, lookFor, MOST, replaceEvery, replaceOne, step } from './matches';
import { isMac } from './Palette';

/** Another `id` for every time it is asked for, also when the bar is there already. */
export interface Asked {
  id: number;
  find: string;
  from: number;
}

interface Props {
  view: EditorView;
  asked: Asked;
  /** What the editor says there is now, such as “2 of 5”. */
  now: { at: number; all: number };
  readOnly: boolean;
  /** Look in all pages. */
  onAll?: (find: string) => void;
  onClose: () => void;
}

export function FindBar({ view, asked, now, readOnly, onAll, onClose }: Props) {
  const [wanted, setWanted] = useState<Wanted>({ find: asked.find });
  const [to, setTo] = useState('');
  const [said, setSaid] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const start = useRef(asked.from);
  const search = (next: Wanted) => {
    setWanted(next);
    setSaid('');
    lookFor(view, next, start.current);
  };
  useEffect(() => {
    start.current = asked.from;
    search({ ...wanted, find: asked.find || wanted.find });
    input.current?.focus();
    input.current?.select();
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    // With another text in the editor, this one is gone already.
    if (view.dom.isConnected) {
      lookFor(view, null);
    }
  }, [view]);
  const close = () => {
    onClose();
    view.focus();
  };
  const toggle = (key: 'exact' | 'word', label: string, Icon: typeof X) => <button type="button" className="ghost" aria-label={label} title={label} aria-pressed={!!wanted[key]} onClick={() => search({ ...wanted, [key]: !wanted[key] })}><Icon size={17} aria-hidden /></button>;
  const go = (way: 1 | -1) => (setSaid(''), step(view, way));
  return (
    <div className="find-bar" role="search" aria-label="Find in this page" onKeyDown={(e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }}>
      <div className="row">
        <input ref={input} aria-label="Find" placeholder="Find in the text" value={wanted.find} onChange={(e) => search({ ...wanted, find: e.target.value })} onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            go(e.shiftKey ? -1 : 1);
          }
        }} />
        {toggle('exact', 'Capitals count', CaseSensitive)}
        {toggle('word', 'Whole words only', WholeWord)}
        <span className="hint find-count" role="status">{said || (!wanted.find ? '' : now.all === 0 ? 'Not found' : `${now.at < 0 ? '' : `${now.at + 1} of `}${now.all}${now.all >= MOST ? '+' : ''}`)}</span>
        <button type="button" className="ghost" aria-label="Previous" title="Previous (Shift+Enter)" disabled={now.all === 0} onClick={() => go(-1)}><ArrowUp size={17} aria-hidden /></button>
        <button type="button" className="ghost" aria-label="Next" title="Next (Enter)" disabled={now.all === 0} onClick={() => go(1)}><ArrowDown size={17} aria-hidden /></button>
        <button type="button" className="ghost" aria-label="Close" title="Close (Esc)" onClick={close}><X size={17} aria-hidden /></button>
      </div>
      <div className="row">
        {!readOnly && (
          <>
            <input aria-label="Replace with" placeholder="Replace with" value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                replaceOne(view, to);
              }
            }} />
            <button type="button" className="button" disabled={now.all === 0} onClick={() => replaceOne(view, to)}>Replace</button>
            <button type="button" className="button" disabled={now.all === 0} onClick={() => {
              const n = replaceEvery(view, to);
              setSaid(`Replaced ${n}`);
            }}>Replace all</button>
          </>
        )}
        <span className="grow" />
        {onAll && <button type="button" className="ghost" title={`Look in every page of your site (${isMac() ? '⇧⌘F' : 'Ctrl+Shift+F'})`} onClick={() => onAll(wanted.find)}><Files size={16} aria-hidden /> All pages…</button>}
      </div>
    </div>
  );
}

export const readFinding = (view: EditorView) => {
  const now = view.state.field(finding);
  return now ? { at: now.at, all: now.hits.length } : { at: -1, all: 0 };
};
