// Which files of a folder are the site's pages, images and data.

import { folderFor } from './config';
import { isInside, isMedia, isWritablePath } from './paths';
import type { SiteConfig } from './types';

/** A larger file is not listed. */
export const MAX_PAGE_BYTES = 1_000_000;

export const isPage = (file: { path: string; size?: number }, config: SiteConfig) =>
  isWritablePath(file.path) && !!folderFor(file.path, config) && (file.size ?? 0) <= MAX_PAGE_BYTES;

/** The pages to list. */
export const pagesOf = <T extends { path: string; size?: number }>(files: T[], config: SiteConfig): T[] => files.filter((f) => isPage(f, config));

export const isSiteMedia = (path: string, config: SiteConfig) =>
  isMedia(path) && (isInside(config.staticFolder, path) || config.folders.some((d) => !d.path.includes('*') && isInside(d.path, path)));

/** The files a new page can start with. */
export const templatesOf = (paths: string[], config: SiteConfig) =>
  config.templatesFolder ? paths.filter((p) => isInside(config.templatesFolder, p) && isWritablePath(p) && !isMedia(p)).sort((a, b) => a.localeCompare(b)).slice(0, 200) : [];

export const mediaDatabase = (config: SiteConfig) => `${config.root ? `${config.root}/` : ''}.frontmatter/database/mediaDb.json`;
