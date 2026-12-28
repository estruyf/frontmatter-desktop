import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface Command {
  id: string;
  label: string;
  /** What it is: a page, a setting. */
  kind: string;
  hint?: string;
  /** Shown before anything is typed. */
  first?: boolean;
  run: () => void;
}

export const isMac = () => /Mac/.test(navigator.platform);
export const PALETTE_KEY = () => (isMac() ? '⌘P' : 'Ctrl+P');
const SHOWN = 40;

/** What fits what is typed, the best first: a name that starts with it, then a word that does. */
export function find(commands: Command[], typed: string): Command[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return commands.filter((c) => c.first);
  }
  const scored = commands.flatMap((c) => {
    const label = c.label.toLowerCase();
    const all = `${label} ${c.kind} ${c.hint ?? ''}`.toLowerCase();
    if (!words.every((w) => all.includes(w))) {
      return [];
    }
    const score = label.startsWith(words.join(' ')) ? 0 : words.every((w) => ` ${label}`.includes(` ${w}`)) ? 1 : words.every((w) => label.includes(w)) ? 2 : 3;
    return [{ c, score }];
  });
  return scored.sort((a, b) => a.score - b.score).map((s) => s.c);
}

/** Go anywhere, or do something, by typing a part of its name. */
export function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  useEffect(() => ref.current?.showModal(), []);
  const found = useMemo(() => find(commands, typed).slice(0, SHOWN), [commands, typed]);
  const chosen = Math.min(at, found.length - 1);
  const run = (c: Command | undefined) => {
    if (c) {
      ref.current?.close();
      // The dialog gives the focus back first, and then the next screen can take it.
      setTimeout(c.run);
    }
  };
  return (
    <dialog ref={ref} className="palette" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()} aria-label="Go to">
      <div className="palette-input">
        <Search size={17} aria-hidden />
        <input
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={found[chosen] ? `palette-${chosen}` : undefined}
          aria-label="Go to a page, a setting or an action"
          placeholder="Go to a page, a setting or an action"
          autoFocus
          value={typed}
          onChange={(e) => (setTyped(e.target.value), setAt(0))}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) {
              return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setAt(found.length > 0 ? (chosen + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length : 0);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(found[chosen]);
            }
          }}
        />
      </div>
      <ul id="palette-list" role="listbox" aria-label="Results">
        {found.map((c, i) => (
          <li key={c.id} id={`palette-${i}`} role="option" aria-selected={i === chosen} ref={i === chosen ? (li) => li?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => run(c)}>
            <span><strong>{c.label}</strong>{c.hint && <span className={c.kind === 'Page' ? 'page-path' : 'hint'}>{c.hint}</span>}</span>
            <span className="hint">{c.kind}</span>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="hint">Nothing matches.</p>}
    </dialog>
  );
}
