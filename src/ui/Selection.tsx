// Choosing several pages or images, and what can be done with them.

import { FolderInput, Pencil, Play, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Script } from '../core/types';

export interface Selection {
  on: boolean;
  picked: Set<string>;
  start: () => void;
  stop: () => void;
  set: (paths: string[]) => void;
  /** With Shift, everything between the last one and this one, in the order of `shown`. */
  toggle: (path: string, shown: string[], range: boolean) => void;
}

/** `all`: what there is to choose from now. What is gone, or no longer matches, is let go. */
export function useSelection(all: string[]): Selection {
  const [on, setOn] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [last, setLast] = useState('');
  const picked = on && chosen.size > 0 ? new Set(all.filter((p) => chosen.has(p))) : new Set<string>();
  return {
    on, picked,
    start: () => setOn(true),
    stop: () => (setOn(false), setChosen(new Set())),
    set: (paths) => setChosen(new Set(paths)),
    toggle: (path, shown, range) => {
      const next = new Set(picked);
      const [a, b] = [shown.indexOf(last), shown.indexOf(path)];
      if (range && a >= 0 && b >= 0) {
        shown.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((p) => next.add(p));
      } else if (!next.delete(path)) {
        next.add(path);
      }
      setLast(path);
      setChosen(next);
    },
  };
}

interface Props {
  selection: Selection;
  /** Everything that matches, also on the other pages of the list. */
  all: string[];
  what: [one: string, many: string];
  scripts: Script[];
  /** Why a script can't run for this selection; empty when it can. */
  refuse?: (script: Script) => string;
  onRun: (script: Script) => void;
  onEdit?: () => void;
  onMove?: () => void;
  onDelete?: () => void;
  /** More to do with them. */
  more?: Array<{ label: string; icon: ReactNode; run: () => void }>;
}

export function SelectionBar({ selection, all, what, scripts, refuse, onRun, onEdit, onMove, onDelete, more = [] }: Props) {
  if (!selection.on) {
    return null;
  }
  const count = selection.picked.size;
  return (
    <div className="save-bar" role="region" aria-label="Selection">
      <strong role="status">{count === 0 ? `Click the ${what[1]} you want` : `${count} ${count === 1 ? what[0] : what[1]} selected`}</strong>
      <button className="link" onClick={() => selection.set(count === all.length ? [] : all)}>{count === all.length && count > 0 ? 'Select none' : `Select all ${all.length}`}</button>
      <span className="grow" />
      {scripts.length > 0 && (
        <details className="menu up" onClick={(e) => (e.target as HTMLElement).closest('div button') && (e.currentTarget.open = false)}>
          <summary className="button"><Play size={15} /> Run a script</summary>
          <div>
            {count === 0 && <p className="hint">Select {what[1]} first.</p>}
            {scripts.map((s, i) => {
              const why = refuse?.(s) ?? '';
              return <button key={`${s.title} ${i}`} disabled={count === 0 || !!why} onClick={() => onRun(s)}>{s.title}{why && <><br /><span className="hint">{why}</span></>}</button>;
            })}
          </div>
        </details>
      )}
      {more.map((m) => <button key={m.label} className="button" disabled={count === 0} onClick={m.run}>{m.icon} {m.label}</button>)}
      {onMove && <button className="button" disabled={count === 0} onClick={onMove}><FolderInput size={15} /> Move…</button>}
      {onEdit && <button className="button" disabled={count === 0} onClick={onEdit}><Pencil size={15} /> Edit…</button>}
      {onDelete && <button className="button" disabled={count === 0} onClick={onDelete}><Trash2 size={15} /> Delete…</button>}
      <button className="button" onClick={selection.stop}>Done</button>
    </div>
  );
}
