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
  /** `tab`: in a tab of its own. */
  run: (tab?: boolean) => void;
}

export const isMac = () => /Mac/.test(navigator.platform);
export const PALETTE_KEY = () => (isMac() ? '⌘P' : 'Ctrl+P');
/** The usual shortcut for the settings of an app. */
export const isSettingsKey = (e: KeyboardEvent) => e.key === ',' && (isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey) && !e.altKey && !e.shiftKey;
/** Typed first, it leaves the pages out. */
export const ONLY_COMMANDS = '>';
const SHOWN = 40;
/** The heading a kind is under. */
const GROUPS: Record<string, string> = { Page: 'Pages', Open: 'Open now', Action: 'Things you can do', Script: 'Things you can do', Screen: 'Go to', Settings: 'Settings', Search: 'Search' };
const groupOf = (c: Command) => GROUPS[c.kind] ?? c.kind;

/** What fits what is typed, the best first: a name that starts with it, then a word that does. */
export function find(commands: Command[], typed: string): Command[] {
  if (typed.startsWith(ONLY_COMMANDS)) {
    const only = commands.filter((c) => c.kind !== 'Page');
    const rest = typed.slice(ONLY_COMMANDS.length);
    return rest.trim() ? find(only, rest) : only;
  }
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
export function Palette({ commands, onClose, name = 'Go to', label = 'Go to a page, a setting or an action', start = '', searchFor }: { commands: Command[]; onClose: () => void; name?: string; label?: string; start?: string; searchFor?: (typed: string) => Command }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState(start);
  const [at, setAt] = useState(0);
  useEffect(() => ref.current?.showModal(), []);
  let found = useMemo(() => find(commands, typed).slice(0, SHOWN), [commands, typed]);
  if (searchFor && typed.trim() && !typed.startsWith(ONLY_COMMANDS)) {
    found = [...found, searchFor(typed.trim())];
  }
  // By heading, the one with the best match first.
  const groups = [...new Set(found.map(groupOf))];
  found = groups.flatMap((g) => found.filter((c) => groupOf(c) === g));
  const chosen = Math.min(at, found.length - 1);
  const run = (c: Command | undefined, by: { metaKey: boolean; ctrlKey: boolean }) => {
    const tab = isMac() ? by.metaKey : by.ctrlKey;
    if (c) {
      ref.current?.close();
      // The dialog gives the focus back first, and then the next screen can take it.
      setTimeout(() => c.run(tab));
    }
  };
  return (
    <dialog ref={ref} className="palette" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()} aria-label={name}>
      <div className="palette-input">
        <Search size={17} aria-hidden />
        <input
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={found[chosen] ? `palette-${chosen}` : undefined}
          aria-label={label}
          placeholder={label}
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
              run(found[chosen], e);
            }
          }}
        />
      </div>
      <ul id="palette-list" role="listbox" aria-label="Results">
        {found.map((c, i) => [
          groups.length > 1 && (i === 0 || groupOf(found[i - 1]) !== groupOf(c)) && <li key={`group ${groupOf(c)}`} role="presentation" className="palette-group">{!typed && c.kind === 'Page' ? 'Opened before' : groupOf(c)}</li>,
          <li key={c.id} id={`palette-${i}`} role="option" aria-selected={i === chosen} ref={i === chosen ? (li) => li?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={(e) => run(c, e)}>
            <span><strong>{c.label}</strong>{c.hint && <span className={c.kind === 'Page' ? 'page-path' : 'hint'}>{c.hint}</span>}</span>
          </li>,
        ])}
      </ul>
      {found.length === 0 && <p className="hint">Nothing matches.</p>}
      {searchFor && !typed && <p className="hint palette-tip">Type <kbd>{ONLY_COMMANDS}</kbd> for actions and settings only.</p>}
    </dialog>
  );
}
