// Which files of a repository or folder are the site's pages, images and data. The same
// for every backend, so that GitHub and a folder on this computer show the same site.

import { folderFor } from './config';
import { isInside, isMedia, isWritablePath } from './paths';
import type { SiteConfig } from './types';

/** Above this the list would be slow to load; say so rather than fail halfway. */
export const MAX_PAGES = 3000;
export const MAX_PAGE_BYTES = 1_000_000;

export const isPage = (file: { path: string; size?: number }, config: SiteConfig) =>
  isWritablePath(file.path) && !!folderFor(file.path, config) && (file.size ?? 0) <= MAX_PAGE_BYTES;

/** The pages to list, with a notice when there are more than fit. */
export function pagesOf<T extends { path: string; size?: number }>(files: T[], config: SiteConfig, max = MAX_PAGES): T[] {
  const pages = files.filter((f) => isPage(f, config));
  if (pages.length > max) {
    config.notices.push(`This site has ${pages.length} files. Only the first ${max} are listed.`);
    return pages.slice(0, max);
  }
  return pages;
}

export const isSiteMedia = (path: string, config: SiteConfig) =>
  isMedia(path) && (isInside(config.staticFolder, path) || config.folders.some((d) => !d.path.includes('*') && isInside(d.path, path)));

/** The files a new page can start with. */
export const templatesOf = (paths: string[], config: SiteConfig) =>
  config.templatesFolder ? paths.filter((p) => isInside(config.templatesFolder, p) && isWritablePath(p) && !isMedia(p)).sort((a, b) => a.localeCompare(b)).slice(0, 200) : [];

export const mediaDatabase = (config: SiteConfig) => `${config.root ? `${config.root}/` : ''}.frontmatter/database/mediaDb.json`;
