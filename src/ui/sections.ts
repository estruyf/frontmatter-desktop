// The sections of a long form, for a list next to it that says which one is in view.

import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';

const headingsOf = (root: HTMLElement | null) => [...(root?.querySelectorAll<HTMLElement>('section > h2, section > .row:first-child > h2') ?? [])];
/** Where the part that can be read begins, below what stays in view at the top. */
const topOfPage = () => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;

/** `on`: this form has sections to list. `form`: which one it is. */
export function useSections(root: RefObject<HTMLElement | null>, on: boolean, form: string) {
  const [names, setNames] = useState<string[]>([]);
  const [inView, setInView] = useState(0);
  /** The last ones can't come to the top, so what was chosen counts until someone scrolls. */
  const picked = useRef(false);

  // Before it is drawn: the list of the form before this one must not show under it.
  useLayoutEffect(() => {
    setNames([]);
    setInView(0);
    picked.current = false;
    if (!on || !root.current) {
      return;
    }
    let frame = 0;
    const look = () => {
      frame = 0;
      const headings = headingsOf(root.current);
      const next = headings.map((h) => h.textContent ?? '');
      setNames((now) => (now.join('\n') === next.join('\n') ? now : next));
      if (picked.current || headings.length === 0) {
        return;
      }
      // Near the end the line goes down with the scrolling, so that each has its turn.
      const top = topOfPage() + 8;
      const [room, end] = [innerHeight - top, document.documentElement.scrollHeight - innerHeight];
      const way = Math.min(room, end);
      const line = top + (way > 0 ? room * (1 - Math.min(Math.max(end - scrollY, 0), way) / way) : 0);
      setInView(Math.max(0, headings.findLastIndex((h) => h.parentElement!.getBoundingClientRect().top <= line)));
    };
    const soon = () => (frame ||= requestAnimationFrame(look));
    const free = () => (picked.current = false);
    look();
    const watch = new MutationObserver(soon);
    watch.observe(root.current, { childList: true, subtree: true });
    addEventListener('scroll', soon, { passive: true });
    addEventListener('resize', soon);
    const byHand = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    byHand.forEach((name) => addEventListener(name, free, { passive: true }));
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      removeEventListener('scroll', soon);
      removeEventListener('resize', soon);
      byHand.forEach((name) => removeEventListener(name, free));
    };
  }, [root, on, form]);

  const go = useCallback((index: number) => {
    picked.current = true;
    setInView(index);
const section = headingsOf(root.current)[index]?.closest('section');
    // Far away, moving there takes longer than anyone wants to watch.
    const near = !!section && Math.abs(section.getBoundingClientRect().top) < 2 * innerHeight;
    section?.scrollIntoView({ behavior: near && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
  }, [root]);
  return { names, inView, go };
}
