// How the text and the panel next to it share the window. The person's own choice, kept on
// this computer for every site.

import { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { isMac } from './Palette';
import { store, stored } from './site';

/** What is next to the text, if anything. */
export type View = 'standard' | 'focus' | 'preview' | 'site';

export const VIEWS = [
  { id: 'standard', name: 'Write', hint: 'The text, with the details next to it' },
  { id: 'focus', name: 'Focus', hint: 'Only the text. Escape goes back' },
  { id: 'preview', name: 'How it reads', hint: 'The text, and how it reads' },
  { id: 'site', name: 'Your site', hint: 'The text, and your running site' },
] as const;

interface Layout {
  view: View;
  /** Where Escape goes back to from the focus view. */
  before: View;
  /** The same as `side`, for the views that have a preview next to the text. */
  previewSide: number | null;
  siteSide: number | null;
  /** In the focus view, keep the line that is written in the middle. */
  typewriter: boolean;
  /** Show the marks of the Markdown in the text. */
  markdown: boolean;
  /** Show the front matter as it is written, instead of its fields. */
  raw: boolean;
  /** The panel with the details is out of the way. The views with a preview always have theirs. */
  closed: boolean;
  /** Use the whole window, instead of a column in the middle. */
  wide: boolean;
  /** Width of the panel in pixels. One for the fields, the site and the chat, so that nothing
   *  moves when going from one to the other. */
  side: number | null;
}
const KEY = 'editor-layout';
const MIN_SIDE = 300;
const MIN_TEXT = 360;
const GAP = 28;

export function useLayout() {
  const [layout, setLayout] = useState<Layout>(() => ({ view: 'standard', before: 'standard', closed: false, wide: false, side: null, previewSide: null, siteSide: null, typewriter: false, markdown: false, raw: false, ...stored<Partial<Layout>>(KEY, {}) }));
  // Two changes right after each other both count.
  const now = useRef(layout);
  now.current = layout;
  // Every tab has a view of its own. The widths are the same in all of them, so that nothing
  // moves when going from one to the other.
  useEffect(() => {
    const follow = (e: Event) => setLayout((old) => ({ ...old, ...(e as CustomEvent<Partial<Layout>>).detail }));
    addEventListener(KEY, follow);
    return () => removeEventListener(KEY, follow);
  }, []);
  const change = (next: Partial<Layout>) => {
    const all = { ...now.current, ...next };
    now.current = all;
    setLayout(all);
    // Not the focus view: without the menu, a page that opens in it is a surprise.
    store(KEY, { ...all, view: all.view === 'focus' ? all.before : all.view });
    const { view: _, before: _before, ...shared } = next;
    dispatchEvent(new CustomEvent(KEY, { detail: shared }));
  };
  return [layout, change] as const;
}

/** Which of the widths belongs to a view. */
export const sideOf = (view: View) => (view === 'preview' ? 'previewSide' : view === 'site' ? 'siteSide' : 'side');

/** For the element around both. Without a choice, the style sheet decides. */
export const paneStyle = (side: number | null) => ({ '--side': side === null ? undefined : `${side}px` }) as CSSProperties;

/** The bar between the text and the panel: drag it, use the arrow keys, or double-click to
 *  go back to how it was. */
export function Divider({ panes, side, onChange }: { panes: RefObject<HTMLDivElement | null>; side: number | null; onChange: (side: number | null) => void }) {
  const [dragging, setDragging] = useState(false);

  /** What the panel's width would be with its left edge at `x`, within what both need. */
  const measure = (x: number): number => {
    const { right, width } = panes.current!.getBoundingClientRect();
    return Math.round(Math.max(MIN_SIDE, Math.min(width - MIN_TEXT - GAP, right - x - GAP / 2)));
  };
  // While dragging only the style changes: drawing the editor again each time would stutter.
  const show = (value: number) => panes.current!.style.setProperty('--side', `${value}px`);
  const middle = (el: Element) => el.getBoundingClientRect().left + GAP / 2;

  return (
    <div
      className={dragging ? 'divider dragging' : 'divider'}
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the panel"
      aria-valuenow={side ?? undefined}
      tabIndex={0}
      title="Drag to change the width. Double-click to reset."
      onPointerDown={(e) => {
        if (e.button === 0) {
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
        }
      }}
      onPointerMove={(e) => dragging && show(measure(e.clientX))}
      onPointerUp={(e) => {
        if (dragging) {
          setDragging(false);
          // A click without moving is not a choice.
          if (Math.abs(e.clientX - middle(e.currentTarget)) > 1 || panes.current!.style.getPropertyValue('--side') !== (side === null ? '' : `${side}px`)) {
            onChange(measure(e.clientX));
          }
        }
      }}
      onPointerCancel={() => {
        setDragging(false);
        if (side !== null) {
          show(side);
        } else {
          panes.current!.style.removeProperty('--side');
        }
      }}
      onDoubleClick={() => {
        // React leaves a style alone that it did not set itself.
        panes.current!.style.removeProperty('--side');
        onChange(null);
      }}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0;
        if (by) {
          e.preventDefault();
          onChange(measure(middle(e.currentTarget) + by));
        }
      }}
    />
  );
}

/** Open or close the panel next to the text. At the same place for both. */
export function PanelToggle({ closed, onToggle }: { closed: boolean; onToggle: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const latest = useRef(onToggle);
  useEffect(() => {
    latest.current = onToggle;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // By its place: together with Alt, the letter is another one.
      if (e.code === 'KeyB' && e.altKey && !e.shiftKey && (isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.getModifierState('AltGraph')) && button.current?.checkVisibility() && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        e.stopPropagation();
        // What is out of sight can't keep the cursor.
        if (document.activeElement?.closest('.panes > .fields')) {
          button.current.focus();
        }
        latest.current();
      }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);
  return <button ref={button} className="ghost panel-toggle" aria-label="Details panel" aria-expanded={!closed} title={`${closed ? 'Open the panel with the details' : 'Close the panel, for more room to write'} (${isMac() ? '⌥⌘B' : 'Ctrl+Alt+B'})`} onClick={onToggle}>{closed ? <PanelRightOpen size={18} /> : <PanelRightClose size={18} />}</button>;
}

/** Choose what is on the screen. Each view has a number as its shortcut. `onView` gets the view
 *  with a preview that was used last, as there are two of those. */
export function ViewSwitch({ view, views, two, onView }: { view: View; views: ReadonlyArray<(typeof VIEWS)[number]>; two: boolean; onView: (view: View) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const mac = /Mac/.test(navigator.platform);
  const latest = useRef({ views, onView });
  useEffect(() => {
    latest.current = { views, onView };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // With Cmd or Ctrl and Alt, the digits make headings.
      const pressed = mac ? e.metaKey && e.ctrlKey && !e.altKey : e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey;
      const chosen = pressed && group.current?.checkVisibility() && !document.querySelector('dialog[open]') && latest.current.views.find((v) => e.code === `Digit${VIEWS.indexOf(v) + 1}`);
      if (chosen) {
        e.preventDefault();
        latest.current.onView(chosen.id);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [mac]);
  const last = stored<View>(PREVIEW, 'preview');
  const preview = views.some((v) => v.id === last) ? last : 'preview';
  const key = (n: number) => ` (${mac ? '⌃⌘' : 'Alt+'}${n})`;
  return (
    <div ref={group} className="segments" role="group" aria-label="View">
      <button aria-pressed={!two && view === 'standard'} title={`The text, with the details next to it${key(1)}`} onClick={() => onView('standard')}>Write</button>
      <button aria-pressed={!two && (view === 'preview' || view === 'site')} title={`The text, and how it looks${key(3)}`} onClick={() => onView(preview)}>With preview</button>
      <button aria-pressed={view === 'focus'} title={`Only the text${key(2)}`} onClick={() => onView('focus')}>Focus</button>
    </div>
  );
}
/** Which of the two previews was used last. */
export const PREVIEW = 'editor-preview';
