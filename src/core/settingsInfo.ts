// What the settings editor and the setup screen need to know about a site, worked out from
// its list of files. The backend says how a file is read.

import { aboutFiles, readAbout } from './about';
import { looksLikeData } from './dataForm';
import { astroConfig, contentFolders, detectFramework, localImports } from './frameworks';
import { frontMatterHead } from './frontmatter';
import { dirname, isInside, isScriptPath, join } from './paths';
import type { SettingsInfo } from './types';

/** Pages per folder that are read to see which fields they use. */
const SAMPLE = 25;
const MAX_FOLDERS = 40;

export interface Source {
  paths: string[];
  /** Texts read so far, by path. `read` adds to it. */
  texts: Record<string, string>;
  read: (paths: string[]) => Promise<unknown>;
  configPath: string | undefined;
}

export async function gatherSettings({ paths, texts, read, configPath }: Source): Promise<Pick<SettingsInfo, 'path' | 'text' | 'folders' | 'directories' | 'framework' | 'about' | 'astro' | 'scripts' | 'data'>> {
  const root = configPath ? dirname(configPath) : '';
  const below = (p: string) => isInside(root, p);
  await read(['package.json']);
  const found = detectFramework(paths, texts['package.json']);
  const files = found ? aboutFiles(paths, found.framework, found.folder) : [];
  await read(files);
  const about = found ? readAbout(files, texts, found.framework, found.folder) : undefined;
  // A theme comes with pages of its own, to show what it looks like, and archetypes are templates.
  const aside = found?.framework.id === 'hugo' ? ['themes', 'archetypes'].map((d) => join(found.folder, d)!) : [];
  const folders = contentFolders(paths.filter((p) => below(p) && !aside.some((d) => isInside(d, p))), about?.content).slice(0, MAX_FOLDERS);
  const collections = astroConfig(paths.filter(below));
  await read([...(collections ? [collections] : []), ...folders.flatMap((f) => spread(f.pages, SAMPLE))]);

  // The collections file can take choices and schemas from files next to it.
  const astro: Record<string, string> = {};
  let next = collections ? [collections] : [];
  for (let depth = 0; depth < 4 && next.length > 0 && Object.keys(astro).length < 20; depth++) {
    await read(next);
    next.forEach((p) => (astro[p] = texts[p] ?? ''));
    next = [...new Set(next.flatMap((p) => Object.values(localImports(p, astro[p], (x) => paths.includes(x)))))].filter((p) => astro[p] === undefined);
  }

  return {
    path: configPath ?? 'frontmatter.json',
    text: configPath ? texts[configPath] : '',
    folders: folders.map(({ path, pages, likely }) => ({ path, count: pages.length, likely, heads: spread(pages, SAMPLE).map((p) => frontMatterHead(texts[p] ?? '')) })),
    directories: [...new Set(paths.flatMap(parents))].filter((p) => p && !p.split('/').some((s) => s.startsWith('.git') || s === 'node_modules')).sort((a, b) => a.localeCompare(b)).slice(0, 5000),
    // The ones in a folder for scripts first; a site has many other files that end the same.
    scripts: paths.filter((p) => below(p) && isScriptPath(p)).sort((a, b) => Number(/(^|\/)scripts?\//.test(b)) - Number(/(^|\/)scripts?\//.test(a)) || a.localeCompare(b)).slice(0, 500),
    data: paths.filter((p) => below(p) && looksLikeData(p)).sort((a, b) => a.localeCompare(b)).slice(0, 200),
    framework: found && { id: found.framework.id, folder: found.folder },
    about,
    astro: collections ? { path: collections, files: astro } : null,
  };
}

/** Every folder a file is in: `a/b/c.md` is in `a/b` and `a`. */
const parents = (path: string) => path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));

/** Some of a list, taken evenly, so that old and new pages both count. */
const spread = <T>(all: T[], max: number) => (all.length <= max ? all : Array.from({ length: max }, (_, i) => all[Math.floor((i * all.length) / max)]));
