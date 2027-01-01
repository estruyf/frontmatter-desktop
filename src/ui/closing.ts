import type { FocusEvent } from 'react';

/** For a `<details>` that is a menu: it closes when the focus leaves it.
 *
 *  It can have the focus itself, so a press on words in it, or on a button that is off, is not
 *  leaving. Without that it closes during the press, and then Chromium crashes, with all of the
 *  window (Electron 45). */
export const closesOnLeave = {
  tabIndex: -1,
  onBlur: (e: FocusEvent<HTMLDetailsElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      e.currentTarget.open = false;
    }
  },
};
