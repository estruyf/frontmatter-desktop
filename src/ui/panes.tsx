// How the text and the panel next to it share the window. The person's own choice, kept on
// this computer for every site.

import { BookOpen, Columns2, FileText, Focus, MonitorPlay, MoveHorizontal } from 'lucide-react';
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { store, stored } from './site';

/** What is next to the text, if anything. */
export type View = 'standard' | 'focus' | 'preview' | 'site';

export const VIEWS = [
  { id: 'standard', name: 'Standard', hint: 'The text, with the fields next to it', Icon: FileText },
  { id: 'focus', name: 'Focus', hint: 'Only the text. Escape goes back', Icon: Focus },
  { id: 'preview', name: 'Writing preview', hint: 'Markdown, and how it reads', Icon: Columns2 },
  { id: 'site', name: 'Site preview', hint: 'The text, and your running site', Icon: MonitorPlay },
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
  const [layout, setLayout] = useState<Layout>(() => ({ view: 'standard', before: 'standard', wide: false, side: null, previewSide: null, siteSide: null, typewriter: false, ...stored<Partial<Layout>>(KEY, {}) }));
  // Every tab has a view of its own. The widths are the same in all of them, so that nothing
  // moves when going from one to the other.
  useEffect(() => {
    const follow = (e: Event) => setLayout((old) => ({ ...old, ...(e as CustomEvent<Partial<Layout>>).detail }));
    addEventListener(KEY, follow);
    return () => removeEventListener(KEY, follow);
  }, []);
  const change = (next: Partial<Layout>) => {
    const all = { ...layout, ...next };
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

/** Choose what is on the screen. The number of a view is also its shortcut. */
export function ViewMenu({ view, views, wide, onView, onWide, onBeside }: { view: View; views: ReadonlyArray<(typeof VIEWS)[number]>; wide: boolean; onView: (view: View) => void; onWide: (wide: boolean) => void; onBeside: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const now = VIEWS.find((v) => v.id === view)!;
  const mac = /Mac/.test(navigator.platform);
  const latest = useRef({ views, onView });
  useEffect(() => {
    latest.current = { views, onView };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // With Cmd or Ctrl and Alt, the digits make headings.
      const pressed = mac ? e.metaKey && e.ctrlKey && !e.altKey : e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey;
      const chosen = pressed && menu.current?.checkVisibility() && !document.querySelector('dialog[open]') && latest.current.views.find((v) => e.code === `Digit${VIEWS.indexOf(v) + 1}`);
      if (chosen) {
        e.preventDefault();
        latest.current.onView(chosen.id);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [mac]);
  const close = () => {
    menu.current!.open = false;
  };
  return (
    <details ref={menu} className="menu view-menu" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()} onKeyDown={(e) => {
      if (e.key === 'Escape' && menu.current?.open) {
        e.stopPropagation();
        close();
        menu.current.querySelector('summary')?.focus();
      }
    }}>
      <summary className="button" title="Choose what is next to the text"><now.Icon size={15} aria-hidden /> View<span className="visually-hidden">: {now.name}</span></summary>
      <div>
        {views.map((v) => (
          <button key={v.id} aria-pressed={v.id === view} onClick={() => (close(), onView(v.id))}>
            <v.Icon size={16} aria-hidden />
            <span><strong>{v.name}</strong><small>{v.hint}</small></span>
            <kbd aria-hidden>{mac ? '⌃⌘' : 'Alt+'}{VIEWS.indexOf(v) + 1}</kbd>
          </button>
        ))}
        <button onClick={() => (close(), onBeside())}><BookOpen size={16} aria-hidden /><span><strong>Another page…</strong><small>Read a second page next to this one</small></span></button>
        {(view === 'standard' || view === 'focus') && <button className="wide-toggle" aria-pressed={wide} disabled={view === 'focus'} onClick={() => (close(), onWide(!wide))}><MoveHorizontal size={16} aria-hidden /><span><strong>Use the full width</strong><small>Of the window, instead of a column in the middle</small></span></button>}
      </div>
    </details>
  );
}
