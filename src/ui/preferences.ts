// The choices for the app itself. The server puts them in the page, so that it is never
// shown in the wrong colours first, and they are kept there: see `src/core/preferences.ts`.

import { useSyncExternalStore } from 'react';
import { type Preferences, readPreferences } from '../core/preferences';
import { savePreferences } from './api';

const root = () => document.documentElement;
let now: Preferences | undefined;
const watching = new Set<() => void>();
const get = () => (now ??= readPreferences({ ...root().dataset }));

function show(next: Preferences) {
  now = next;
  Object.assign(root().dataset, next);
  watching.forEach((f) => f());
}

/** Shown at once. When it can not be kept, it goes back and says why. */
export async function prefer(change: Partial<Preferences>): Promise<void> {
  const before = get();
  show({ ...before, ...change });
  try {
    await savePreferences(change);
  } catch (e) {
    show(before);
    throw e;
  }
}

export const usePreferences = () => useSyncExternalStore((f) => (watching.add(f), () => void watching.delete(f)), get);

declare global {
  interface Window {
    /** Show the preferences: false when there is nothing on the screen yet to show them on. */
    frontMatterPreferences?: () => boolean;
  }
}

/** The menu of the app belongs to the window (`desktop/main.ts`), which asks the page to show them. */
export function offerSettings(open: () => void): () => void {
  const mine = () => {
    if (!document.querySelector('dialog[open]')) {
      open();
    }
    return true;
  };
  window.frontMatterPreferences = mine;
  return () => {
    if (window.frontMatterPreferences === mine) {
      delete window.frontMatterPreferences;
    }
  };
}
