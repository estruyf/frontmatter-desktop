// Image paths: from what's written in a file to the file in the repo, and back.

import type { ContentType, MediaMeta, SiteConfig } from './types';
import { basename, dirname, extname, isInside, isMedia, join, relative } from './paths';

/** The repo path an image value points at, or null when it's a URL or doesn't exist. */
export function resolveImage(value: string, filePath: string, config: SiteConfig, exists: (path: string) => boolean): string | null {
  if (!value || /^([a-z][a-z\d+.-]*:|\/\/)/i.test(value)) {
    return null;
  }
  let clean = value.split(/[?#]/)[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // A literal % in a file name.
  }
  const candidates = [join(config.staticFolder, clean), join(dirname(filePath), clean), join(config.root, clean)];
  return candidates.find((c): c is string => c !== null && exists(c)) ?? null;
}

/** What to write in `filePath` to reference the image at `imagePath`. */
export function imageValue(imagePath: string, filePath: string, type: ContentType, config: SiteConfig): string {
  const inContent = config.folders.some((f) => !f.path.includes('*') && isInside(f.path, imagePath));
  if (config.staticRelative || (type.pageBundle && inContent)) {
    return relative(dirname(filePath), imagePath);
  }
  const base = isInside(config.staticFolder, imagePath) ? config.staticFolder : config.root;
  const value = imagePath.slice(base ? base.length + 1 : 0);
  return config.frameworkId === 'hexo' ? value : `/${value}`;
}

export const imageMarkdown = (value: string, alt = '') => `![${alt.replace(/[[\]]/g, '')}](${value.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`;

export function mediaFolders(images: string[], filePath: string, type: ContentType, config: SiteConfig): { folders: string[]; preferred: string } {
  const here = dirname(filePath);
  const bundle = !!type.pageBundle && /^_?index\./i.test(basename(filePath));
  const counts = new Map<string, number>();
  for (const i of images.filter((x) => isMedia(x) && isInside(config.staticFolder, x))) {
    counts.set(dirname(i), (counts.get(dirname(i)) ?? 0) + 1);
  }
  const busiest = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const folders = [...new Set([...(bundle ? [here] : []), config.staticFolder, ...counts.keys()])];
  return { folders: folders.sort((a, b) => a.localeCompare(b)), preferred: bundle ? here : (busiest ?? config.staticFolder) };
}

/** A clean, unused path for an upload. */
export function uploadPath(folder: string, name: string, exists: (path: string) => boolean): string {
  const ext = extname(name) || 'png';
  const stem =
    basename(name)
      .replace(/\.[^.]+$/, '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '') || 'image';
  for (let i = 0; ; i++) {
    const path = join(folder, `${stem}${i ? `-${i}` : ''}.${ext}`) as string;
    if (!exists(path)) {
      return path;
    }
  }
}

/** Look up titles, alt texts and captions in the extension's media database, which nests
 *  lower-case folder names. */
export function mediaMeta(text: string | undefined, root: string): (path: string) => MediaMeta | undefined {
  let db: Record<string, unknown> = {};
  try {
    db = (text && JSON.parse(text)) || {};
  } catch {
    // Without it, images only miss their saved captions.
  }
  return (path) => {
    let node: unknown = db;
    for (const part of (root ? path.slice(root.length + 1) : path).toLowerCase().split('/')) {
      node = node && typeof node === 'object' && Object.hasOwn(node, part) ? (node as Record<string, unknown>)[part] : undefined;
    }
    if (!node || typeof node !== 'object') {
      return undefined;
    }
    const found = Object.fromEntries(['title', 'alt', 'caption'].flatMap((k) => (typeof (node as MediaMeta)[k as keyof MediaMeta] === 'string' ? [[k, (node as MediaMeta)[k as keyof MediaMeta]]] : [])));
    return Object.keys(found).length > 0 ? found : undefined;
  };
}
