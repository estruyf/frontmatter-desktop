// Site generators, and what a new configuration needs to know about them. From the
// extension's FrameworkDetectors.

import { basename, dirname, isInside, join, relative } from './paths';

export interface Framework {
  id: string;
  title: string;
  /** Folder with images and other files that are published as they are. */
  statics?: string;
  start: string;
  server: string;
  files: string[];
  packages: string[];
}

export const frameworks: Framework[] = [
  { id: 'astro', title: 'Astro', statics: 'public', start: 'npm run dev', server: 'http://localhost:4321', files: ['astro.config.mjs', 'astro.config.ts', 'astro.config.js', 'astro.config.mts'], packages: ['astro'] },
  { id: 'gatsby', title: 'Gatsby', statics: 'static', start: 'npx gatsby develop', server: 'http://localhost:8000', files: ['gatsby-config.js', 'gatsby-config.ts'], packages: ['gatsby'] },
  { id: 'docusaurus', title: 'Docusaurus', statics: 'static', start: 'npx docusaurus start', server: 'http://localhost:3000', files: ['docusaurus.config.js', 'docusaurus.config.ts'], packages: ['@docusaurus/core'] },
  { id: 'next', title: 'Next.js', statics: 'public', start: 'npx next dev', server: 'http://localhost:3000', files: ['next.config.js', 'next.config.mjs', 'next.config.ts'], packages: ['next'] },
  { id: 'nuxt', title: 'Nuxt', statics: 'public', start: 'npx nuxt dev', server: 'http://localhost:3000', files: ['nuxt.config.js', 'nuxt.config.ts'], packages: ['nuxt'] },
  { id: '11ty', title: 'Eleventy', start: 'npx @11ty/eleventy --serve', server: 'http://localhost:8080', files: ['.eleventy.js', 'eleventy.config.js', 'eleventy.config.mjs'], packages: ['@11ty/eleventy'] },
  { id: 'hexo', title: 'Hexo', statics: 'source', start: 'npx hexo-cli server', server: 'http://localhost:4000', files: [], packages: ['hexo'] },
  { id: 'jekyll', title: 'Jekyll', statics: 'assets', start: 'bundle exec jekyll serve --livereload', server: 'http://localhost:4000', files: ['Gemfile'], packages: [] },
  { id: 'hugo', title: 'Hugo', statics: 'static', start: 'hugo server -D', server: 'http://localhost:1313', files: ['hugo.toml', 'hugo.yaml', 'hugo.yml', 'hugo.json', 'config.toml', 'config.yaml', 'config.yml'], packages: [] },
];

/** The site's framework and the folder it is in, which is not always the top one. */
export function detectFramework(paths: string[], packageJson: string | undefined): { framework: Framework; folder: string } | null {
  let packages: Record<string, unknown> = {};
  try {
    const { dependencies, devDependencies } = JSON.parse(packageJson ?? '{}') as Record<string, object | undefined>;
    packages = { ...dependencies, ...devDependencies };
  } catch {
    // The files tell enough.
  }
  const byPackage = frameworks.find((f) => f.packages.some((p) => p in packages));
  if (byPackage) {
    return { framework: byPackage, folder: '' };
  }
  const near = paths.filter((p) => p.split('/').length <= 4 && !p.includes('node_modules/')).sort((a, b) => a.split('/').length - b.split('/').length);
  for (const framework of frameworks) {
    const file = near.find((p) => framework.files.includes(basename(p)));
    if (file) {
      // Hugo's settings can be in a folder of their own.
      return { framework, folder: framework.id === 'hugo' ? dirname(file).replace(/(^|\/)config\/_default$/, '') : dirname(file) };
    }
  }
  return null;
}

const PARENTS = /^((?:.*\/)?(?:src\/content|content|source|src\/pages))\/(.+)$/;
const OTHER = /^(readme|changelog|license|contributing|code_of_conduct|security|support|agents|claude|todo|backlog)\b/i;

/** Folders that look like they hold content, with their pages. The deepest folder that still
 *  belongs together: `content/posts`, not `content` or `content/posts/2026`.
 *  `own`: the folder for all pages, when the site says which. */
export function contentFolders(paths: string[], own?: string): Array<{ path: string; pages: string[]; likely: boolean }> {
  const found = new Map<string, { pages: string[]; likely: boolean }>();
  for (const p of paths) {
    const dir = dirname(p);
    if (!/\.(md|mdx|markdown)$/i.test(p) || !dir || OTHER.test(basename(p)) || dir.split('/').some((s) => s.startsWith('.') || s === 'node_modules')) {
      continue;
    }
    const m: string[] | null = own && isInside(own, p) ? [p, own, relative(own, p)] : PARENTS.exec(p);
    const first = dir.split('/')[0];
    const path = m ? (m[2].includes('/') ? `${m[1]}/${m[2].split('/')[0]}` : m[1]) : first;
    const likely = !!m || /^(_?posts|_drafts|blog|articles|docs|pages|news)$/i.test(first);
    const entry = found.get(path) ?? { pages: [], likely };
    entry.pages.push(p);
    found.set(path, entry);
  }
  return [...found].map(([path, f]) => ({ path, ...f })).sort((a, b) => Number(b.likely) - Number(a.likely) || b.pages.length - a.pages.length || a.path.localeCompare(b.path));
}

/** Astro's file with content collections, if there is one. */
export const astroConfig = (paths: string[]) =>
  paths
    .filter((p) => /(^|\/)src\/(content\.config|content\/config)\.(ts|mts|js|mjs)$/.test(p) && !p.includes('node_modules/'))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];

/** The files a script imports by relative path, out of the ones that exist. */
export function localImports(path: string, text: string, exists: (path: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, from] of text.matchAll(/\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const base = join(dirname(path), from);
    const bare = base?.replace(/\.(m?js|m?ts)$/, '');
    const found = base && [base, ...['.ts', '.mts', '.js', '.mjs', '/index.ts', '/index.js'].map((e) => bare + e)].find((p) => /\.(m?js|m?ts|json)$/.test(p) && exists(p));
    if (found) {
      out[from] = found;
    }
  }
  return out;
}

/** Whether pages refer to images by a path next to the page, as Astro's `image()` wants. */
export const usesRelativeImages = (files: Record<string, string>) => Object.values(files).some((t) => /\(\s*\{\s*image\s*\}\s*\)/.test(t) && /\bimage\(\)/.test(t));
