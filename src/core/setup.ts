// A first frontmatter.json, from what the repository already has.

import type { Collection } from './astro';
import { DEFAULT_CONTENT_TYPE } from './config';
import { frameworks } from './frameworks';
import { fieldsFromPages, titleFor } from './infer';
import { basename, dirname, isInside, join, relative } from './paths';
import { FOLDERS, plainPath, SCHEMA, TYPES, workspacePath } from './settings';
import type { ContentType, Field, SettingsInfo } from './types';

/** A folder that can be part of the site, with the content type its pages would get. */
export interface Suggestion {
  /** From the site's own folder. */
  path: string;
  title: string;
  /** null when it is not known. */
  count: number | null;
  likely: boolean;
  from: 'astro' | 'pages' | 'standard';
  fields: Field[];
  skipped: string[];
  /** Where its pages are on the site, when that can be told. */
  previewPath?: string;
}

const fromRoot = (root: string, path: string) => (root ? relative(root, path) : path);
const overlap = (a: string, b: string) => a === b || isInside(a, b) || isInside(b, a);

/** Folders to offer. `root` is the folder with the settings; `taken` are paths that are already set up. */
export function suggestFolders(info: SettingsInfo, collections: Collection[], root = '', taken: string[] = []): Suggestion[] {
  const known = collections.filter((c) => c.folder !== null && isInside(root, c.folder));
  const all = [
    ...known.map((c): Suggestion => {
      const count = info.folders.find((f) => f.path === c.folder)?.count ?? null;
      return { path: fromRoot(root, c.folder!), title: titleFor(c.name), count, likely: true, from: 'astro', fields: c.fields, skipped: c.skipped, previewPath: previewFor(c.folder!) };
    }),
    ...info.folders
      .filter((f) => isInside(root, f.path) && !known.some((c) => overlap(c.folder!, f.path)))
      .map((f): Suggestion => ({ ...suggestionFor(fromRoot(root, f.path), f.heads), count: f.count, likely: f.likely, previewPath: previewFor(f.path) })),
  ];
  return all.filter((s) => s.path && !taken.some((t) => overlap(t, s.path)));
}

/** Any folder, with the fields its pages have. */
export function suggestionFor(path: string, heads: string[]): Suggestion {
  const fields = fieldsFromPages(heads);
  return fields.length > 0
    ? { path, title: titleFor(basename(path)), count: null, likely: true, from: 'pages', fields, skipped: [] }
    : { path, title: titleFor(basename(path)), count: null, likely: true, from: 'standard', fields: DEFAULT_CONTENT_TYPE.fields, skipped: [] };
}

/** `src/content/blog` is usually `/blog` on the site. Starlight's `docs` are at the top. */
function previewFor(path: string): string | undefined {
  const inside = /(?:^|\/)(?:src\/content|content|src\/pages)\/(.+)$/.exec(path)?.[1];
  return !inside || path.endsWith('src/content/docs') ? undefined : inside;
}

/** A content type for a folder, with a name that is still free. */
export function typeFor(s: Suggestion, names: string[]): ContentType {
  const base = plainPath(basename(s.path)).toLowerCase().replace(/[^\p{L}\d]+/gu, '-').replace(/^-|-$/g, '') || 'page';
  let name = base;
  for (let i = 2; names.includes(name); i++) {
    name = `${base}-${i}`;
  }
  return { name, pageBundle: false, clearEmpty: true, ...(s.previewPath ? { previewPath: s.previewPath } : {}), fields: s.fields };
}

export const folderSetting = (s: Suggestion, type: string) => ({ title: s.title, path: workspacePath(s.path), contentTypes: [type] });

export interface Images {
  path: string;
  /** Pages point at images from where they are themselves, as with Astro's `src/assets`. */
  relative: boolean;
}

/** Where the images probably are. */
export function suggestImages(info: SettingsInfo, frameworkId: string | undefined, relativeImages: boolean): Images {
  const inFolder = info.framework?.folder ?? '';
  const assets = join(inFolder, 'src/assets')!;
  if (relativeImages && info.directories.includes(assets)) {
    return { path: assets, relative: true };
  }
  const statics = frameworks.find((f) => f.id === frameworkId)?.statics;
  return { path: statics ? join(inFolder, statics)! : ['public', 'static', 'assets'].find((d) => info.directories.includes(d)) ?? '', relative: false };
}

export function newSettings(frameworkId: string | undefined, atRoot: boolean, folders: Suggestion[], images: Images, host = ''): string {
  const framework = frameworks.find((f) => f.id === frameworkId);
  const types: ContentType[] = [];
  const pageFolders = folders.map((s) => {
    const type = typeFor(s, types.map((t) => t.name));
    types.push(type);
    return folderSetting(s, type.name);
  });
  const settings = {
    $schema: SCHEMA,
    ...(framework ? { 'frontMatter.framework.id': framework.id, 'frontMatter.preview.host': framework.server } : {}),
    // The command runs in the top folder, so elsewhere it would not find the site.
    ...(framework && atRoot ? { 'frontMatter.framework.startCommand': framework.start } : {}),
    ...(host.trim() ? { 'frontMatter.website.host': host.trim() } : {}),
    'frontMatter.content.publicFolder': images.relative ? { path: workspacePath(images.path), relative: true } : images.path,
    [FOLDERS]: pageFolders,
    [TYPES]: types,
  };
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/** The folder with the settings, which paths in them start from. */
export const rootOf = (info: SettingsInfo) => dirname(info.path);
