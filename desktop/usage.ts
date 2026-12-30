// Counts how many people use the app: once a day it asks visitorbadge.io to add one to a counter,
// as the dashboard of the VS Code extension does. Nothing is sent along: no name, version or site.
// It can be turned off in the preferences, and only a released app does it. The numbers are on
// https://visitorbadge.io/status?path=https%3A%2F%2Ffrontmatter.codes%2Fmetrics%2Fdesktop

import { readFileSync, writeFileSync } from 'node:fs';

export const COUNTER = `https://api.visitorbadge.io/api/visitors?path=${encodeURIComponent('https://frontmatter.codes/metrics/desktop')}`;
/** Late enough to turn it off first, the first time. */
export const FIRST_COUNT = 5 * 60_000;
const LOOK_EVERY = 60 * 60_000;

/** `file` keeps the last day that was counted. `wanted` is asked every time, so a change counts at once. */
export function countUsage({ file, wanted, ask = (url) => fetch(url, { signal: AbortSignal.timeout(10_000) }) }: { file: string; wanted: () => boolean; ask?: (url: string) => Promise<{ ok: boolean }> }): () => void {
  let counted = '';
  try {
    counted = readFileSync(file, 'utf8');
  } catch {
    // Never counted yet.
  }
  const look = async () => {
    const today = new Date().toISOString().slice(0, 10);
    if (wanted() && counted !== today) {
      try {
        if ((await ask(COUNTER)).ok) {
          counted = today;
          writeFileSync(file, today);
        }
      } catch {
        // Offline: the next time, or not at all. It is only a number.
      }
    }
  };
  let every: ReturnType<typeof setInterval> | undefined;
  const first = setTimeout(() => {
    void look();
    every = setInterval(() => void look(), LOOK_EVERY);
  }, FIRST_COUNT);
  return () => (clearTimeout(first), clearInterval(every));
}
