// The site's settings file: what is in it, what a new one could start with, and saving it.

import { findConfigFile } from '../core/config';
import { astroConfig, contentFolders, detectFramework, localImports } from '../core/frameworks';
import { frontMatterHead } from '../core/frontmatter';
import { dirname, isInside } from '../core/paths';
import { refuseSettings } from '../core/settings';
import type { SettingsInfo } from '../core/types';
import { commit, gh, base, openSite, readPage, readTexts, readTree } from './github';
import { BadRequest } from './respond';

/** Pages per folder that are read to see which fields they use. */
const SAMPLE = 25;
const MAX_FOLDERS = 40;

export async function readSettingsInfo(token: string, owner: string, repo: string, branchArg?: string): Promise<SettingsInfo> {
  const info = await gh<{ default_branch: string; permissions?: { push?: boolean } }>(token, base(owner, repo));
  const branch = branchArg || info.default_branch;
  const own = await readTree(token, owner, repo, branch);
  const shas = new Map(own.files.map((f) => [f.path, f.sha]));
  const configPath = findConfigFile([...shas.keys()]);

  // With settings, content can also be in submodules; `openSite` finds those.
  const site = configPath ? await openSite(token, owner, repo, branch) : null;
  const texts: Record<string, string> = site?.texts ?? {};
  const paths = site ? [...site.files.keys()] : [...shas.keys()];
  const read = site?.read ?? (async (wanted: string[]) => void Object.assign(texts, await readTexts(token, owner, repo, wanted.filter((p) => shas.has(p) && texts[p] === undefined), shas)));

  const root = configPath ? dirname(configPath) : '';
  const below = (p: string) => isInside(root, p);
  const folders = contentFolders(paths.filter(below)).slice(0, MAX_FOLDERS);
  const collections = astroConfig(paths.filter(below));
  await read(['package.json', ...(collections ? [collections] : []), ...folders.flatMap((f) => spread(f.pages, SAMPLE))]);

  // The collections file can take choices and schemas from files next to it.
  const astro: Record<string, string> = {};
  let next = collections ? [collections] : [];
  for (let depth = 0; depth < 4 && next.length > 0 && Object.keys(astro).length < 20; depth++) {
    await read(next);
    next.forEach((p) => (astro[p] = texts[p] ?? ''));
    next = [...new Set(next.flatMap((p) => Object.values(localImports(p, astro[p], (x) => paths.includes(x)))))].filter((p) => astro[p] === undefined);
  }

  const found = detectFramework(paths, texts['package.json']);
  return {
    branch,
    canPush: !!info.permissions?.push,
    path: configPath ?? 'frontmatter.json',
    sha: configPath ? shas.get(configPath)! : null,
    text: configPath ? texts[configPath] : '',
    folders: folders.map(({ path, pages, likely }) => ({ path, count: pages.length, likely, heads: spread(pages, SAMPLE).map((p) => frontMatterHead(texts[p] ?? '')) })),
    directories: [...new Set(paths.flatMap(parents))].filter((p) => p && !p.split('/').some((s) => s.startsWith('.git') || s === 'node_modules')).sort((a, b) => a.localeCompare(b)).slice(0, 5000),
    framework: found && { id: found.framework.id, folder: found.folder },
    astro: collections ? { path: collections, files: astro } : null,
  };
}

/** Every folder a file is in: `a/b/c.md` is in `a/b` and `a`. */
const parents = (path: string) => path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));

/** Some of a list, taken evenly, so that old and new pages both count. */
const spread = <T>(all: T[], max: number) => (all.length <= max ? all : Array.from({ length: max }, (_, i) => all[Math.floor((i * all.length) / max)]));

export async function saveSettings(token: string, owner: string, repo: string, branch: string, path: string, baseSha: string | null, text: string, message: string) {
  const tree = await readTree(token, owner, repo, branch);
  const expected = findConfigFile(tree.files.map((f) => f.path)) ?? 'frontmatter.json';
  if (path !== expected) {
    throw new BadRequest(`The settings of this site are in “${expected}”.`);
  }
  const current = baseSha ? await readPage(token, owner, repo, branch, path) : null;
  // When it is not the version the edit started from, `commit` refuses it below.
  if (!current || current.sha === baseSha) {
    const refused = refuseSettings(current?.text ?? null, text);
    if (refused) {
      throw new BadRequest(refused);
    }
  }
  const { shas } = await commit(token, owner, repo, branch, [{ path, baseSha, content: text }], message);
  return { sha: shas[path] };
}

