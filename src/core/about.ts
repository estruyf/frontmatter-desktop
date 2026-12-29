// What the settings of the site builder tell: the address of the site, where its pages are, and
// what a new page starts with. Only read as data, nothing of it is run.

import { parse as parseToml } from 'smol-toml';
import { parse as parseYaml } from 'yaml';
import type { Framework } from './frameworks';
import { frontMatterHead } from './frontmatter';
import { join, relative } from './paths';
import type { SiteAbout } from './types';

const HUGO = ['hugo', 'config', 'config/_default/hugo', 'config/_default/config'].flatMap((name) => ['toml', 'yaml', 'yml', 'json'].map((ext) => `${name}.${ext}`));
const MAX_ARCHETYPES = 20;

/** The files to read for it, out of the ones that exist. */
export function aboutFiles(paths: string[], framework: Framework, folder: string): string[] {
  const has = new Set(paths);
  const own = (names: string[]) => names.map((n) => join(folder, n)!).filter((p) => has.has(p));
  if (framework.id === 'hugo') {
    const inside = join(folder, 'archetypes')!;
    return [...own(HUGO), ...paths.filter((p) => p.startsWith(`${inside}/`) && archetypeName(relative(inside, p))).slice(0, MAX_ARCHETYPES)];
  }
  return own(framework.id === 'jekyll' || framework.id === 'hexo' ? ['_config.yml'] : framework.id === 'astro' || framework.id === 'docusaurus' ? framework.files : []);
}

/** `posts.md`, or `posts/index.md` for pages with a folder of their own. */
const archetypeName = (path: string) => /^([^/]+?)(?:\/index)?\.md$/.exec(path)?.[1];

export function readAbout(files: string[], texts: Record<string, string>, framework: Framework, folder: string): SiteAbout {
  const about: SiteAbout = { archetypes: [] };
  if (framework.id === 'astro' || framework.id === 'docusaurus') {
    const name = framework.id === 'astro' ? 'site' : 'url';
    const code = files.map((f) => texts[f] ?? '').join('\n').replace(/^\s*\/\/.*$/gm, '');
    about.address = addressFrom(new RegExp(`\\b${name}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`).exec(code)?.[1]);
    about.languages = framework.id === 'astro' ? languagesInCode(code) : undefined;
    return about;
  }
  const inside = join(folder, 'archetypes')!;
  // The first one that has a setting wins, as the main file of a site is before its folder.
  const settings = files.filter((f) => !f.startsWith(`${inside}/`)).map((f) => readData(f, texts[f] ?? '')).reduceRight<Record<string, unknown>>((all, next) => ({ ...all, ...next }), {});
  // Hugo does not mind capitals in the names of its settings.
  const get = (name: string) => Object.entries(settings).find(([k]) => k.toLowerCase() === name)?.[1];
  about.address = addressFrom(get(framework.id === 'hugo' ? 'baseurl' : 'url'));
  if (framework.id === 'hugo') {
    const content = get('contentdir');
    about.content = join(folder, typeof content === 'string' && content.trim() ? content.trim() : 'content') ?? undefined;
    const languages = get('languages');
    if (languages && typeof languages === 'object') {
      const main = get('defaultcontentlanguage');
      about.languages = languagesFrom(Object.entries(languages).sort(([, a], [, b]) => weight(a) - weight(b)).map(([code]) => code), typeof main === 'string' ? main : undefined);
    }
    const links = get('permalinks');
    const page = links && typeof links === 'object' && 'page' in links && typeof links.page === 'object' ? links.page : links;
    about.permalinks = Object.fromEntries(Object.entries(page ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
    about.archetypes = files.flatMap((f) => {
      const name = f.startsWith(`${inside}/`) && archetypeName(relative(inside, f));
      return name ? [{ name, head: filledIn(frontMatterHead(texts[f] ?? '')) }] : [];
    });
  }
  return about;
}

const weight = (v: unknown) => Number((v as { weight?: unknown } | null)?.weight) || Infinity;
const languagesFrom = (codes: string[], main?: string): SiteAbout['languages'] => (codes.length > 1 ? { codes, ...(main && { main }) } : undefined);

/** `i18n: { locales: ['en', { path: 'nl', codes: ['nl-BE'] }], defaultLocale: 'en' }` in the settings of Astro. */
function languagesInCode(code: string): SiteAbout['languages'] {
  const from = /\bi18n\s*:\s*\{/.exec(code);
  const part = from ? code.slice(from.index, from.index + 4000) : '';
  const start = /\blocales\s*:\s*\[/.exec(part);
  if (!start) {
    return undefined;
  }
  const rest = part.slice(start.index + start[0].length);
  let depth = 1;
  let end = 0;
  while (end < rest.length && depth > 0) {
    depth += rest[end] === '[' ? 1 : rest[end] === ']' ? -1 : 0;
    end++;
  }
  // One with several codes goes by its path, which is what its folder is called.
  const list = rest.slice(0, end - 1).replace(/\{[^}]*\}/g, (o) => /\bpath\s*:\s*(['"`][^'"`]+['"`])/.exec(o)?.[1] ?? '');
  return languagesFrom([...list.matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]), /\bdefaultLocale\s*:\s*['"`]([^'"`]+)/.exec(part)?.[1]);
}

function readData(path: string, text: string): Record<string, unknown> {
  try {
    const value: unknown = path.endsWith('.toml') ? parseToml(text) : path.endsWith('.json') ? JSON.parse(text) : parseYaml(text, { logLevel: 'error' });
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Not the one that new sites come with. */
function addressFrom(value: unknown): string | undefined {
  const url = typeof value === 'string' && /^https?:\/\//.test(value.trim()) ? URL.parse(value.trim()) : null;
  return !url || /(^|\.)(example\.(com|org|net)|localhost|yoursite\.com|your-docusaurus-site\.example\.com)$/.test(url.hostname) || url.hostname.endsWith('.example') ? undefined : url.href.replace(/\/$/, '');
}

/** An archetype is a template, so what Hugo would fill in gets an example first. */
const filledIn = (head: string) => head.replace(/(["']?)\{\{((?:(?!\}\})[\s\S])*)\}\}\1/g, (_, quote: string, code: string) => (/\.Date|now/i.test(code) ? '2026-01-01' : quote ? `${quote}Text${quote}` : 'Text'));
