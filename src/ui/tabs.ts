// Which pages are open next to each other, as tabs.

export interface Tabs {
  paths: readonly string[];
  /** The tab that a normal click uses again. The others were opened as a tab on purpose, and
   *  stay until someone closes them. */
  loose: string | null;
}
export const NO_TABS: Tabs = { paths: [], loose: null };

/** A normal click: go to its tab, or show it in the loose one. */
export function visit(tabs: Tabs, path: string): Tabs {
  if (tabs.paths.includes(path)) {
    return tabs;
  }
  const { loose } = tabs;
  return { paths: loose !== null && tabs.paths.includes(loose) ? tabs.paths.map((p) => (p === loose ? path : p)) : [...tabs.paths, path], loose: path };
}

/** Open it as a tab of its own, after the one that is shown. That one was worth a second page,
 *  so it stays as well. */
export function add(tabs: Tabs, path: string, shown?: string): Tabs {
  const loose = tabs.loose === path || tabs.loose === shown ? null : tabs.loose;
  if (tabs.paths.includes(path)) {
    return { ...tabs, loose };
  }
  const at = shown === undefined ? -1 : tabs.paths.indexOf(shown);
  return { paths: at < 0 ? [...tabs.paths, path] : tabs.paths.toSpliced(at + 1, 0, path), loose };
}

export const only = (tabs: Tabs, keep: (path: string) => boolean): Tabs =>
  tabs.paths.every(keep) ? tabs : { paths: tabs.paths.filter(keep), loose: tabs.loose !== null && keep(tabs.loose) ? tabs.loose : null };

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

export const rename = (tabs: Tabs, name: (path: string) => string): Tabs => ({ paths: tabs.paths.map(name), loose: tabs.loose === null ? null : name(tabs.loose) });
