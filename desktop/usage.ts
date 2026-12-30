// Counts how many people use the app: once a day it asks visitorbadge.io to add one to the counter
// of the VS Code extension. Only the version is sent along. The total is shared with the extension;
// https://visitorbadge.io/status/estruyf/frontmatter-usage lists each day's count per version.
// It can be turned off in the preferences, and only a released app does it.

import { readFileSync, writeFileSync } from 'node:fs';

/** `desktop-` and the version, as the extension has `dashboard-`, `panel-` and `preview-` with its own. */
export const counterOf = (version: string) => `https://api.visitorbadge.io/api/combined?${new URLSearchParams({ user: 'estruyf', repo: 'frontmatter-usage', countColor: '#263759', slug: `desktop-${version}` })}`;
/** Late enough to turn it off first, the first time. */
export const FIRST_COUNT = 5 * 60_000;
const LOOK_EVERY = 60 * 60_000;

/** `file` keeps the last day that was counted. `wanted` is asked every time, so a change counts at once. */
export function countUsage({ version, file, wanted, ask = (url) => fetch(url, { signal: AbortSignal.timeout(10_000) }) }: { version: string; file: string; wanted: () => boolean; ask?: (url: string) => Promise<{ ok: boolean }> }): () => void {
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
        if ((await ask(counterOf(version))).ok) {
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
