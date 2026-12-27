// How the text and the panel next to it share the window. The person's own choice, kept on
// this computer for every site.

import { type CSSProperties, type RefObject, useState } from 'react';
import { store, stored } from './site';

interface Layout {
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
  const [layout, setLayout] = useState<Layout>(() => ({ wide: false, side: null, ...stored<Partial<Layout>>(KEY, {}) }));
  const change = (next: Partial<Layout>) =>
    setLayout((old) => {
      const all = { ...old, ...next };
      store(KEY, all);
      return all;
    });
  return [layout, change] as const;
}

/** For the element around both. Without a choice, the style sheet decides. */
export const paneStyle = ({ side }: Layout) => ({ '--side': side === null ? undefined : `${side}px` }) as CSSProperties;

/** The bar between the text and the panel: drag it, use the arrow keys, or double-click to
 *  go back to how it was. */
export function Divider({ panes, layout, onChange }: { panes: RefObject<HTMLDivElement | null>; layout: Layout; onChange: (next: Partial<Layout>) => void }) {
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
      aria-valuenow={layout.side ?? undefined}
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
          if (Math.abs(e.clientX - middle(e.currentTarget)) > 1 || panes.current!.style.getPropertyValue('--side') !== (layout.side === null ? '' : `${layout.side}px`)) {
            onChange({ side: measure(e.clientX) });
          }
        }
      }}
      onPointerCancel={() => {
        setDragging(false);
        if (layout.side !== null) {
          show(layout.side);
        } else {
          panes.current!.style.removeProperty('--side');
        }
      }}
      onDoubleClick={() => {
        // React leaves a style alone that it did not set itself.
        panes.current!.style.removeProperty('--side');
        onChange({ side: null });
      }}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0;
        if (by) {
          e.preventDefault();
          onChange({ side: measure(middle(e.currentTarget) + by) });
        }
      }}
    />
  );
}
