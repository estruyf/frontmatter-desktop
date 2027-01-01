// A button at the words that are selected in the chat, to ask something about them.

import { TextQuote } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { offerInMenu } from './menu';

/** What is selected, when all of it is in this element. */
export function selectedIn(el: HTMLElement | null): { text: string; range: Range } | null {
  const selection = getSelection();
  if (!el || !selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const text = selection.toString().trim();
  return text && el.contains(range.commonAncestorContainer) ? { text, range } : null;
}

export function QuoteButton({ within, onQuote }: { within: RefObject<HTMLElement | null>; onQuote: (text: string) => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const latest = useRef(onQuote);
  useEffect(() => {
    latest.current = onQuote;
  });
  const quote = () => {
    const chosen = selectedIn(within.current);
    if (chosen) {
      getSelection()?.removeAllRanges();
      // The browser tells that the selection is gone a moment later.
      setAt(null);
      latest.current(chosen.text);
    }
  };
  const run = useRef(quote);
  run.current = quote;
  useEffect(() => {
    const el = within.current;
    if (!el) {
      return;
    }
    // Not in the way while someone is still selecting.
    let pressed = false;
    const look = () => {
      const chosen = pressed ? null : selectedIn(el);
      const words = chosen?.range.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      if (!words || words.bottom < box.top || words.top > box.bottom) {
        setAt(null);
        return;
      }
      // Above the words, or below them when there is no room.
      const above = Math.max(words.top, box.top) - 38;
      setAt({ left: Math.max(box.left, Math.min(box.right - 92, words.left + words.width / 2 - 46)), top: above >= box.top - 30 ? above : Math.min(words.bottom + 6, box.bottom - 38) });
    };
    const down = (e: PointerEvent) => {
      pressed = e.button === 0 && el.contains(e.target as Node);
    };
    const up = () => {
      pressed = false;
      look();
    };
    const menu = () => {
      if (selectedIn(el)) {
        offerInMenu('Quote in my message', () => run.current());
      }
    };
    document.addEventListener('selectionchange', look);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    // Also when the page or the panel moves.
    window.addEventListener('scroll', look, true);
    window.addEventListener('resize', look);
    el.addEventListener('contextmenu', menu);
    return () => {
      document.removeEventListener('selectionchange', look);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      window.removeEventListener('scroll', look, true);
      window.removeEventListener('resize', look);
      el.removeEventListener('contextmenu', menu);
    };
  }, [within]);
  // The press keeps the selection, which is what it is about.
  return at && <button type="button" className="button quote-button" style={at} title="Ask something about these words" onMouseDown={(e) => e.preventDefault()} onClick={quote}><TextQuote size={15} aria-hidden /> Quote</button>;
}
