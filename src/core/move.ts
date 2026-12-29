// Renaming and moving a page. A page that is the index of a folder of its own moves with
// that folder, so its images come along.

import { folderFor } from './config';
import { nameFor } from './create';
import { basename, dirname, globToRegExp, isInside, isSafePath, join } from './paths';
import type { ContentType, FrontMatterData, PageFolder, SiteConfig } from './types';

/** What is moved for a page: its file, or the folder it is the index of. */
export interface Unit {
  /** The file or the folder. */
  path: string;
  bundle: boolean;
  /** The folder it is in. */
  dir: string;
  /** Its name, without the extension of a file. */
  name: string;
}

export function unitOf(path: string, type: ContentType | undefined, config: SiteConfig): Unit {
  const [dir, file] = [dirname(path), basename(path)];
  const index = (type?.pageBundle && type.defaultFileName) || 'index';
  const root = folderFor(path, config)?.path;
  if (file.startsWith(`${index}.`) && root !== undefined && dir && !globToRegExp(root).test(dir) && !holdsPages(dir, config)) {
    return { path: dir, bundle: true, dir: dirname(dir), name: basename(dir) };
  }
  return { path, bundle: false, dir, name: file.replace(/\.[^.]+$/, '') };
}

/** A folder of the settings, or one with such a folder in it. That one never moves. */
export const holdsPages = (dir: string, config: SiteConfig) => config.folders.some((f) => f.path === dir || isInside(dir, f.path));

/** Where the file or folder ends up. Throws when the name can't be used. */
export function movedTo(unit: Unit, dir: string, name: string): string {
  const wanted = name.trim();
  if (!wanted) {
    throw new Error('Give it a name.');
  }
  // eslint-disable-next-line no-control-regex
  if (/[/\\:*?"<>|\x00-\x1f]/.test(wanted) || /^\.|\.$/.test(wanted)) {
    throw new Error('A name can’t start or end with a dot, or have any of these: / \\ : * ? " < > |');
  }
  const extension = unit.bundle ? '' : basename(unit.path).slice(unit.name.length);
  const to = join(dir, wanted + extension);
  if (!to || !isSafePath(to)) {
    throw new Error('This name can’t be used.');
  }
  return to;
}

/** The path of a file after the move. */
export const afterMove = (path: string, from: string, to: string) => (path === from ? to : isInside(from, path) ? to + path.slice(from.length) : path);

/** The name the page would get if it were made now, or null when there is none or it has it. */
export function nameFromTitle(unit: Unit, page: { title: string; date: Date | null; data: FrontMatterData }, folder: PageFolder | undefined, type: ContentType, config: SiteConfig, paths: string[]): string | null {
  if (!folder || !page.title) {
    return null;
  }
  try {
    // A prefix can name folders too. The page stays in the one it is in.
    const name = basename(nameFor(page.title, folder, type, config, paths, { name: unit.name, date: page.date, data: page.data }));
    return name === unit.name ? null : name;
  } catch {
    return null;
  }
}

/** The folders a page can move to: those of the settings, and the ones in them that are in use. */
export function placesFor(pages: string[], config: SiteConfig, typeOf: (path: string) => ContentType | undefined): string[] {
  const set = new Set(config.folders.filter((f) => !f.path.includes('*')).map((f) => f.path));
  pages.forEach((p) => set.add(unitOf(p, typeOf(p), config).dir));
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** The same page in the other languages of the site: where it is, or would be. */
export function translationsOf(path: string, config: SiteConfig): Array<{ code: string; locale: string; path: string }> {
  const own = folderFor(path, config);
  // A folder with a wildcard is several ones, so there is no telling where the other would be.
  if (!own?.language || own.path.includes('*')) {
    return [];
  }
  return config.folders.flatMap((f) => {
    const to = f.source === own.source && f.language && f.language !== own.language ? join(f.path, path.slice(own.path.length)) : null;
    return to ? [{ code: f.language!, locale: f.locale!, path: to }] : [];
  });
}

/** What moves along when a page does: the same page in other languages, so that they stay a pair. */
export function movedAlong(page: string, unit: Unit, to: string, there: string[], config: SiteConfig, typeOf: (path: string) => ContentType | undefined): Array<{ locale: string; page: string; from: string; to: string }> {
  const after = translationsOf(afterMove(page, unit.path, to), config);
  return translationsOf(page, config).filter((t) => there.includes(t.path)).flatMap((t) => {
    const target = after.find((a) => a.code === t.code)?.path;
    const own = unitOf(t.path, typeOf(t.path), config);
    return !target || own.bundle !== unit.bundle ? [] : [{ locale: t.locale, page: t.path, from: own.path, to: own.bundle ? dirname(target) : target }];
  });
}
