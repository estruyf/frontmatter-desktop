// A dropdown to search in, for lists that are too long to look through, and for ones where a
// writer can also fill in something that is not in the list.

import { Check, ChevronsUpDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

export interface Option {
  value: string;
  label: string;
  hint?: string;
}
/** With more than this, a list has a box to search in. */
export const MANY = 10;
const SHOWN = 100;

/** What fits what is typed, the ones that start with it first. */
export function matching<T extends Option>(options: T[], typed: string): T[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const scored = options.flatMap((o) => {
    const label = o.label.toLowerCase();
    const all = `${label} ${o.value} ${o.hint ?? ''}`.toLowerCase();
    return words.every((w) => all.includes(w)) ? [{ o, score: label.startsWith(words.join(' ')) ? 0 : words.every((w) => ` ${label}`.includes(` ${w}`)) ? 1 : 2 }] : [];
  });
  return scored.sort((a, b) => a.score - b.score).map((s) => s.o);
}

interface Props {
  id: string;
  options: Option[];
  /** The one that is chosen now. Without it, the button only says to choose. */
  value?: string;
  /** On the button when nothing is chosen. */
  empty: string;
  disabled: boolean;
  onChoose: (value: string) => void;
  /** Absent when there has to be one. */
  onClear?: () => void;
  /** Take something that is not in the list. */
  onOther?: (text: string) => void;
}

export function Combo({ id, options, value, empty, disabled, onChoose, onClear, onOther }: Props) {
  const list = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const current = options.find((o) => o.value === value);
  const words = typed.trim();
  const found = matching(options, words);
  const rows: Array<{ key: string; label: string; hint?: string; run: () => void; chosen?: boolean; quiet?: boolean }> = [
    ...(value && onClear && !words ? [{ key: 'none', label: 'None', run: onClear, quiet: true }] : []),
    ...found.slice(0, SHOWN).map((o) => ({ key: `is ${o.value}`, label: o.label, hint: o.hint, chosen: o.value === value, run: () => onChoose(o.value) })),
    ...(onOther && words && !options.some((o) => [o.label, o.value].some((t) => t.toLowerCase() === words.toLowerCase())) ? [{ key: 'other', label: `Use “${words}”`, run: () => onOther(words) }] : []),
  ];
  const chosen = Math.min(at, rows.length - 1);

  useEffect(() => {
    if (open) {
      // At the end of the panel there is no room below it yet.
      box.current?.querySelector('.combo-list')?.scrollIntoView({ block: 'nearest' });
      box.current?.querySelector('input')?.focus({ preventScroll: true });
    }
  }, [open]);
  const start = (text = '') => {
    setTyped(text);
    setAt(text || !value ? 0 : Math.max(0, options.findIndex((o) => o.value === value) + (onClear ? 1 : 0)));
    setOpen(true);
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) {
      button.current?.focus();
    }
  };
  return (
    <div className="combo" ref={box} onBlur={(e) => open && !e.currentTarget.contains(e.relatedTarget) && close(false)}>
      <button
        ref={button} id={id} type="button" className="combo-button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? close() : start())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            start();
          } else if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
            // As in any dropdown, you can just start to type.
            e.preventDefault();
            start(e.key);
          }
        }}
      >
        <span className={value ? 'grow' : 'grow muted'}>{current?.label ?? (value || empty)}</span><ChevronsUpDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="combo-list">
          <input
            role="combobox" aria-expanded aria-controls={list} aria-activedescendant={rows[chosen] ? `${list}-${chosen}` : undefined} aria-label={onOther ? 'Search, or type something else' : 'Search'}
            placeholder={onOther ? 'Search, or type something else' : 'Search'} autoComplete="off" value={typed}
            onChange={(e) => (setTyped(e.target.value), setAt(0))}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) {
                return;
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setAt(rows.length > 0 ? (chosen + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length : 0);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (rows[chosen]) {
                  rows[chosen].run();
                  close();
                }
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          />
          <ul id={list} role="listbox" aria-label="Choices">
            {rows.map((r, i) => (
              <li
                key={r.key} id={`${list}-${i}`} role="option" aria-selected={i === chosen} ref={i === chosen ? (li) => li?.scrollIntoView({ block: 'nearest' }) : undefined}
                // The box to type in keeps the focus, or the list would close first.
                onMouseDown={(e) => e.preventDefault()} onClick={() => (r.run(), close())}
              >
                <span className={r.quiet ? 'grow muted' : 'grow'}>{r.label}{r.hint && <span className="hint">{r.hint}</span>}</span>
                {r.chosen && <Check size={14} aria-label="Chosen now" />}
              </li>
            ))}
          </ul>
          {rows.length === 0 && <p className="hint">Nothing matches.</p>}
          {found.length > SHOWN && <p className="hint">The first {SHOWN} of {found.length}. Type to find another.</p>}
        </div>
      )}
    </div>
  );
}
