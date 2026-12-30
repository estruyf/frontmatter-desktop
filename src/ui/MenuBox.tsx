// A menu that opens at a button, in the top layer of the window, so that nothing cuts it off.

import { type ReactNode, type RefObject, useEffect, useLayoutEffect } from 'react';

interface Props {
  box: RefObject<HTMLDivElement | null>;
  label: string;
  /** The button it was opened with. */
  button: HTMLElement;
  onClose: () => void;
  /** What makes it larger or smaller while it is open, such as an error. */
  size?: unknown;
  icons?: boolean;
  children: ReactNode;
}

export function Menu({ box: ref, label, button, onClose, size, icons, children }: Props) {
  useLayoutEffect(() => {
    const box = ref.current!;
    if (!box.matches(':popover-open')) {
      box.showPopover();
    }
    const at = button.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = box;
    const below = at.bottom + 4 + h <= innerHeight - 8;
    // Never over its own button: a second click there would be for what lies on top of it.
    const beside = !below && at.top - h - 4 < 8;
    const left = !beside ? at.right - w : at.right + 4 + w <= innerWidth - 8 ? at.right + 4 : at.left - w - 4;
    box.style.top = `${below ? at.bottom + 4 : beside ? Math.max(8, Math.min(at.top, innerHeight - h - 8)) : at.top - h - 4}px`;
    box.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
  }, [ref, button, size]);
  useEffect(() => {
    const box = ref.current!;
    box.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const toggled = (e: Event) => (e as ToggleEvent).newState === 'closed' && onClose();
    // The page moves away from under the menu, so the menu goes.
    const scrolled = (e: Event) => !box.contains(e.target as Node) && onClose();
    box.addEventListener('toggle', toggled);
    addEventListener('scroll', scrolled, true);
    addEventListener('resize', onClose);
    return () => {
      box.removeEventListener('toggle', toggled);
      removeEventListener('scroll', scrolled, true);
      removeEventListener('resize', onClose);
    };
  }, [ref, onClose]);
  return (
    <div
      ref={ref}
      popover="auto"
      className={icons ? 'page-menu with-icons' : 'page-menu'}
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step) {
          e.preventDefault();
          const all = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), a')];
          all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
        }
      }}
    >
      {children}
    </div>
  );
}
