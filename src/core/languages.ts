// The languages of a site. As in the extension, there is one list in the settings, each language
// has a folder in every folder of pages, and a page folder says which one is its main language.
// A folder can also have a list of its own.

import { addTo, setAt } from './jsonc';
import { dirname, isInside, join } from './paths';
import { FOLDERS, originOf, ownFolders, plainPath, type Raw } from './settings';
import type { PageFolder, SettingsInfo, SiteConfig } from './types';

export const LANGUAGES = 'frontMatter.content.i18n';

export interface Language {
  code: string;
  title: string;
  /** Inside each folder of pages. Empty for a main language whose pages are in the folder itself. */
  path: string;
}

/** To choose from, and what a folder with such a name most likely is. */
export const COMMON = ['ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'ga', 'gl', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'lt', 'lv', 'ms', 'nb', 'nl', 'nn', 'no', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'tr', 'uk', 'ur', 'vi', 'zh', 'zh-CN', 'zh-TW'];

const names = new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard', fallback: 'none' });
/** `nl` → `Dutch`, or nothing when it is not a language. */
export function languageName(code: string): string | undefined {
  try {
    return names.of(code) ?? undefined;
  } catch {
    return undefined;
  }
}
/** From what someone typed: a name such as `Dutch`, or a code such as `nl-BE`. */
export function languageFrom(typed: string): Pick<Language, 'code' | 'title'> | null {
  const text = typed.trim();
  const code = COMMON.find((c) => languageName(c)?.toLowerCase() === text.toLowerCase()) ?? (/^[a-z]{2,3}([-_][a-z\d]{2,8})*$/i.test(text) ? canonical(text) : undefined);
  const title = code && languageName(code);
  return code && title ? { code, title } : null;
}
function canonical(code: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(code.replace(/_/g, '-'))[0];
  } catch {
    return undefined;
  }
}

/** A settings file, the main one first. */
export interface Source {
  path: string;
  text: string;
  raw: Raw;
}
export interface FolderUse {
  title: string;
  /** As in the settings, without `[[workspace]]`. */
  path: string;
  file: string;
  at: Array<string | number>;
  on: boolean;
}
export interface LanguageList {
  file: string;
  at: Array<string | number>;
  languages: Language[];
  /** The code of the main one. */
  main: string;
  folders: FolderUse[];
  /** Only for one folder, which has a list of its own. */
  own: boolean;
}

const read = (list: unknown): Language[] =>
  (Array.isArray(list) ? (list as Raw[]) : []).filter((l) => typeof l?.locale === 'string' && l.locale).map((l) => ({ code: l.locale as string, title: String(l.title || languageName(l.locale as string) || l.locale), path: plainPath(l.path) }));

/** The list that all folders share, and the ones of single folders. */
export function languageLists(sources: Source[]): LanguageList[] {
  const home = originOf(sources, LANGUAGES) ?? sources[0];
  const shared: LanguageList = { file: home.path, at: [LANGUAGES], languages: read(home.raw[LANGUAGES]), main: '', folders: [], own: false };
  const lists = [shared];
  const seen = new Set<string>();
  for (const source of sources) {
    ownFolders(source.raw).forEach((f, i) => {
      const path = plainPath(f?.path);
      if (!path || seen.has(path)) {
        return;
      }
      seen.add(path);
      const use: FolderUse = { title: String(f.title || path), path, file: source.path, at: [FOLDERS, i], on: typeof f.defaultLocale === 'string' && f.defaultLocale !== '' };
      const own = read(f.locales);
      if (own.length > 0) {
        lists.push({ file: source.path, at: [...use.at, 'locales'], languages: own, main: use.on ? String(f.defaultLocale) : own[0].code, folders: [use], own: true });
      } else {
        shared.folders.push(use);
        shared.main ||= use.on ? String(f.defaultLocale) : '';
      }
    });
  }
  shared.main ||= (shared.languages.find((l) => !l.path) ?? shared.languages[0])?.code ?? '';
  return lists;
}

/** One change to one file. */
export interface Edit {
  file: string;
  change: (text: string) => string;
}
const written = (l: Language) => ({ title: l.title, locale: l.code, path: l.path });

/** Make a site have more than one language. The first is the main one. */
export const turnOn = (list: LanguageList, languages: Language[], folders: string[]): Edit[] => [
  { file: list.file, change: (t) => setAt(t, list.at, languages.map(written)) },
  ...list.folders.filter((f) => folders.includes(f.path)).map((f) => mainIn(f, languages[0].code)),
];
export const mainIn = (folder: FolderUse, main: string | null): Edit => ({ file: folder.file, change: (t) => setAt(t, [...folder.at, 'defaultLocale'], main ?? undefined) });
export const setMain = (list: LanguageList, code: string): Edit[] => list.folders.filter((f) => f.on).map((f) => mainIn(f, code));
export const addLanguage = (list: LanguageList, language: Language): Edit => ({ file: list.file, change: (t) => addTo(t, list.at, written(language)) });
/** Where it is in the file, which can have more in it than what is shown. */
const placeIn = (list: LanguageList, sources: Source[], code: string) => {
  const raw = sources.find((s) => s.path === list.file)!.raw;
  const all = list.at.reduce<unknown>((v, k) => (v as Raw)?.[k], raw) as Raw[];
  return [...list.at, all.findIndex((l) => l?.locale === code)];
};
export const changeLanguage = (list: LanguageList, sources: Source[], code: string, key: 'title' | 'path', value: string): Edit => ({ file: list.file, change: (t) => setAt(t, [...placeIn(list, sources, code), key], value) });
export const removeLanguage = (list: LanguageList, sources: Source[], code: string): Edit => ({ file: list.file, change: (t) => setAt(t, placeIn(list, sources, code), undefined) });
/** Back to one language. The pages stay where they are. */
export const turnOff = (list: LanguageList): Edit[] => [
  ...list.folders.filter((f) => f.on).map((f) => mainIn(f, null)),
  { file: list.file, change: (t) => setAt(t, list.at, undefined) },
];

/** What is wrong with a list, for who makes it. */
export function problemsOfLanguages(list: LanguageList): string[] {
  const { languages, main } = list;
  const missing = languages.filter((l) => l.code !== main && !l.path);
  const shared = languages.filter((l, i) => languages.findIndex((x) => x.path === l.path) !== i && l.path);
  return [
    ...missing.map((l) => `${l.title} needs a folder of its own, or its pages can’t be told apart.`),
    ...shared.map((l) => `${l.title} has the same folder as another language.`),
  ];
}

/** The languages that are there already: folders with the name of one, or what the site
 *  builder has in its own settings. The first is the main one. */
export function findLanguages(info: Pick<SettingsInfo, 'path' | 'directories' | 'about'>, folders: FolderUse[]): { languages: Language[]; from: 'folders' | 'site' } | null {
  const root = dirname(info.path);
  const about = info.about?.languages;
  const inside = new Set(folders.flatMap((f) => {
    const at = join(root, f.path);
    return at ? info.directories.filter((d) => dirname(d) === at).map((d) => d.slice(at.length + 1)) : [];
  }));
  const known = about?.codes ?? [];
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const there = [...inside].filter((d) => [...known, ...COMMON].some((c) => same(c, d)));
  // “it” or “no” alone can be a folder about something else.
  const sure = there.length > 1 || there.some((d) => known.some((c) => same(c, d)));
  const codes = known.length > 1 ? known : sure ? there : [];
  if (codes.length === 0) {
    return null;
  }
  const folder = (code: string) => there.find((d) => same(d, code));
  const all = codes.map((code) => ({ code: languageFrom(code)?.code ?? code, title: languageName(code) ?? code, path: folder(code) ?? code }));
  const main = all.find((l) => about?.main && same(l.code, about.main)) ?? all.find((l) => l.code === 'en' && folder('en')) ?? (known.length > 1 ? all[0] : undefined);
  if (!main) {
    // Only translations have a folder, so the main language is what is around them. Not known which.
    return { languages: [{ code: '', title: '', path: '' }, ...all], from: 'folders' };
  }
  return { languages: [{ ...main, path: folder(main.code) ?? '' }, ...all.filter((l) => l !== main)], from: known.length > 1 ? 'site' : 'folders' };
}

/** How many pages there are now in each language of a list. */
export function countPages(list: LanguageList, pages: string[], root: string): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(list.languages.map((l) => [l.code, 0]));
  const places = list.folders.filter((f) => f.on).flatMap((f) => list.languages.map((l) => ({ code: l.code, at: join(root, f.path, l.path) }))).filter((p): p is { code: string; at: string } => p.at !== null).sort((a, b) => b.at.length - a.at.length);
  for (const page of pages) {
    const place = places.find((p) => isInside(p.at, page));
    if (place) {
      counts[place.code]++;
    }
  }
  return counts;
}

/** The languages of the pages that are shown, the main one first. */
export function languagesOf(config: SiteConfig): Array<{ code: string; title: string }> {
  const all = config.folders.filter((f): f is PageFolder & { language: string } => !!f.language).sort((a, b) => Number(!!a.translation) - Number(!!b.translation));
  return [...new Map(all.map((f) => [f.language, { code: f.language, title: f.locale! }])).values()];
}
