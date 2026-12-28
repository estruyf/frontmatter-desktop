// Which pages are open next to each other, as tabs. Each page that is opened gets one, and keeps
// it until someone closes it.

export interface Tabs {
  paths: readonly string[];
}
export const NO_TABS: Tabs = { paths: [] };

/** Open it in a tab after the one that is shown, or else as the last one. */
export function add(tabs: Tabs, path: string, shown?: string): Tabs {
  if (tabs.paths.includes(path)) {
    return tabs;
  }
  const at = shown === undefined ? -1 : tabs.paths.indexOf(shown);
  return { paths: at < 0 ? [...tabs.paths, path] : tabs.paths.toSpliced(at + 1, 0, path) };
}

export const only = (tabs: Tabs, keep: (path: string) => boolean): Tabs => (tabs.paths.every(keep) ? tabs : { paths: tabs.paths.filter(keep) });

/** The tab to show when this one closes: the one after it, or else before it. */
export function nextTo({ paths }: Tabs, path: string): string | undefined {
  const at = paths.indexOf(path);
  return paths[at + 1] ?? paths[at - 1];
}

/** The next tab, or the one before, around the ends. */
export function step({ paths }: Tabs, shown: string | undefined, by: 1 | -1): string | undefined {
  const at = shown === undefined ? -1 : paths.indexOf(shown);
  return at < 0 ? paths.at(by === 1 ? 0 : -1) : paths[(at + by + paths.length) % paths.length];
}

export const rename = (tabs: Tabs, name: (path: string) => string): Tabs => ({ paths: tabs.paths.map(name) });
