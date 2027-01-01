// The files of a site as a tree of folders, and finding one in it.

import { basename } from './paths';

export interface TreeRow {
  path: string;
  name: string;
  folder: boolean;
  /** 1 for what is in the folder of the site itself. */
  level: number;
}

interface Folder {
  folders: Map<string, Folder>;
  files: string[];
}
export type Tree = Folder;

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const empty = (): Folder => ({ folders: new Map(), files: [] });

export function treeOf(paths: readonly string[]): Tree {
  const root = empty();
  for (const path of paths) {
    const parts = path.split('/');
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.folders.get(part);
      if (!next) {
        at.folders.set(part, (next = empty()));
      }
      at = next;
    }
    at.files.push(parts.at(-1)!);
  }
  return root;
}

/** What is in sight, from top to bottom: folders first, and only what is in the open ones. */
export function rowsOf(tree: Tree, open: ReadonlySet<string>, prefix = '', level = 1): TreeRow[] {
  const folders = [...tree.folders].sort(([a], [b]) => order(a, b)).flatMap(([name, inside]): TreeRow[] => {
    const path = prefix + name;
    // Not spread into a call: a folder can have more files than that takes.
    return [{ path, name, folder: true, level }].concat(open.has(path) ? rowsOf(inside, open, `${path}/`, level + 1) : []);
  });
  return folders.concat([...tree.files].sort(order).map((name) => ({ path: prefix + name, name, folder: false, level })));
}

/** The folders a file is in, the outer one first. */
export const foldersOf = (path: string): string[] => path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));

/** The files with every typed word in their path. Those with all of them in their name come first. */
export function findFiles(paths: readonly string[], typed: string): string[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const found = paths.filter(has).map((path) => ({ path, named: has(basename(path)) }));
  return found.sort((a, b) => Number(b.named) - Number(a.named) || order(a.path, b.path)).map((f) => f.path);
}
