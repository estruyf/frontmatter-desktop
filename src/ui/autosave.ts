// Pages that write themselves to the folder a moment after the last change. What still waits for
// that can be asked to go now, such as right before publishing.

import { useEffect, useRef } from 'react';

const WAIT_MS = 900;
const waiting = new Map<string, () => Promise<void>>();
const running = new Set<Promise<unknown>>();

/** Remember a save until it is done, so that `saveWaiting` can wait for it. */
export function follow<T>(work: Promise<T>): Promise<T> {
  running.add(work);
  const done = () => void running.delete(work);
  work.then(done, done);
  return work;
}

/** Save what was typed a moment ago in every page that is open, and wait for what is saved already. */
export async function saveWaiting(): Promise<void> {
  // Something can be typed while it saves. Not for ever: a page that can't be saved says why.
  for (let round = 0; round < 5 && waiting.size + running.size > 0; round++) {
    await Promise.allSettled([...running, ...[...waiting.values()].map((save) => save())]);
    // The page has to notice that it is saved.
    await new Promise((next) => setTimeout(next, 30));
  }
}

/** `change`: another one each time something changed. `ready`: there is something to save, and nothing in its way. */
export function useAutosave(path: string, change: unknown, ready: boolean, save: () => Promise<void>) {
  const latest = useRef({ ready, save });
  latest.current = { ready, save };
  useEffect(() => {
    if (!ready) {
      return;
    }
    const now = () => latest.current.save();
    waiting.set(path, now);
    const timer = setTimeout(() => void now(), WAIT_MS);
    return () => {
      clearTimeout(timer);
      waiting.delete(path);
    };
  }, [path, change, ready]);
  // A tab that closes takes its last words along.
  useEffect(() => () => {
    if (latest.current.ready) {
      void latest.current.save();
    }
  }, []);
}
