// Reads a site's Front Matter configuration from repo files: frontmatter.json, local
// `extends` files and the split `.frontmatter/config/**` files. Mirrors SettingsHelper in
// the extension. Nothing here evaluates repo content: dynamic (JavaScript) configuration
// is reported as unsupported instead.

import { readCards } from './cards';
import { isTimeZone } from './dates';
import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import { IMAGE_RULES, IMAGE_SIZES, imageRules, imageSizes } from './imageRules';
import { languageName } from './languages';
import type { ContentType, DataFile, DataFolder, Field, MediaType, PageFolder, Platform, Schema, Script, SiteConfig, Snippet } from './types';
import { basename, dirname, globToRegExp, isInside, join } from './paths';

const KEY = 'frontMatter.';
const CONFIG_FILE = 'frontmatter.json';

export class ConfigError extends Error {}
/** The folder is fine, but was never set up. */
export class NoConfigError extends ConfigError {}

export const DEFAULT_CONTENT_TYPE: ContentType = {
  name: 'default',
  pageBundle: false,
  fields: [
    { title: 'Title', name: 'title', type: 'string' },
    { title: 'Description', name: 'description', type: 'string' },
    { title: 'Publishing date', name: 'date', type: 'datetime', isPublishDate: true },
    { title: 'Content preview', name: 'preview', type: 'image' },
    { title: 'Is in draft', name: 'draft', type: 'draft' },
    { title: 'Tags', name: 'tags', type: 'tags' },
    { title: 'Categories', name: 'categories', type: 'categories' },
  ],
};

/** Settings merged item by item, and the property that identifies an item. */
const ARRAY_SETTINGS: Record<string, string> = {
  'taxonomy.contentTypes': 'name',
  'taxonomy.fieldGroups': 'id',
  'taxonomy.customTaxonomy': 'id',
  'content.pageFolders': 'path',
  'content.i18n': 'locale',
  'custom.scripts': 'id',
  'data.files': 'id',
  'data.folders': 'id',
  'data.types': 'id',
};

type Raw = Record<string, unknown>;

/** The config closest to the repo root wins, so a monorepo's own config beats a sample's. */
export function findConfigFile(paths: string[]): string | undefined {
  return paths
    .filter((p) => basename(p) === CONFIG_FILE && !p.split('/').includes('node_modules'))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
}

/** Every file buildConfig may ask for, so they can be fetched in one go. */
export function configFiles(paths: string[], configPath: string): string[] {
  const dot = join(dirname(configPath), '.frontmatter') as string;
  return paths.filter(
    (p) =>
      p === configPath ||
      (isInside(`${dot}/config`, p) && p.endsWith('.json')) ||
      p === `${dot}/database/taxonomyDb.json`,
  );
}

export function localExtends(configPath: string, text: string): string[] {
  const list = readJson(text, configPath)[`${KEY}extends`];
  return Array.isArray(list)
    ? list
        .filter((e): e is string => typeof e === 'string' && e.endsWith('.json') && !/^https?:/i.test(e))
        .map((e) => join(dirname(configPath), stripWorkspace(e)))
        .filter((e): e is string => e !== null)
    : [];
}

/** Addresses on the internet the site takes settings from, as the extension does. */
export function remoteExtends(configPath: string, text: string): string[] {
  const list = readJson(text, configPath)[`${KEY}extends`];
  return Array.isArray(list) ? list.filter((e): e is string => typeof e === 'string' && /^https?:\/\/.+\.json$/i.test(e)) : [];
}

/** The settings as the extension has them in memory: the file itself, what it extends, and
 *  the files under `.frontmatter/config`. `sources` says which file a setting's items are in. */
export function rawConfig(configPath: string, files: Record<string, string>): { raw: Raw; notices: string[] } {
  const root = dirname(configPath);
  const notices: string[] = [];
  const raw: Raw = { ...readJson(files[configPath] ?? '', configPath) };
  const own = { ...raw };

  const extended = own[`${KEY}extends`];
  for (const entry of Array.isArray(extended) ? extended : []) {
    if (typeof entry !== 'string' || !entry.endsWith('.json')) {
      continue;
    }
    const remote = /^https?:/i.test(entry);
    const path = remote ? entry : (join(dirname(configPath), stripWorkspace(entry)) as string);
    if (files[path] === undefined) {
      notices.push(remote ? `The settings from “${entry}” could not be loaded.` : `The extended settings file "${path}" was not found.`);
      continue;
    }
    extend(raw, own, readJson(files[path], path));
  }

  const splitRoot = join(root, '.frontmatter/config') as string;
  for (const path of Object.keys(files).filter((p) => isInside(splitRoot, p)).sort((a, b) => a.localeCompare(b))) {
    const setting = dirname(path.slice(splitRoot.length + 1)).split('/').join('.').toLowerCase();
    const known = Object.keys(ARRAY_SETTINGS).find((s) => setting === s.toLowerCase() || setting.startsWith(`${s.toLowerCase()}.`));
    if (known) {
      addItem(raw, known, readJson(files[path], path));
    } else if (setting === 'content.snippets' || setting.startsWith('content.snippets.')) {
      addSnippets(raw, { [basename(path).replace(/\.json$/, '')]: readJson(files[path], path) });
    }
  }
  return { raw, notices };
}

/** Scripts the site adds to the app's own screens: `extensibility.scripts`. */
export function extensibilityScripts(raw: Raw): string[] {
  const list = raw[`${KEY}extensibility.scripts`];
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : [];
}

/** Whether a new page can start with something a script of the site makes. */
export const placeholderScripts = (raw: Raw): boolean => array(raw[`${KEY}content.placeholders`]).some((p) => typeof p?.script === 'string' && p.script !== '');

/** Whether a page type runs a script for each new page. */
export const runsAfterCreating = (raw: Raw): boolean => array(raw[`${KEY}taxonomy.contentTypes`]).some((t) => typeof t?.postScript === 'string' && t.postScript !== '');

/** The file with the site's own function over its settings, when it has one. */
export function dynamicConfigPath(configPath: string, raw: Raw): string | undefined {
  const path = raw[`${KEY}config.dynamicFilePath`];
  return typeof path === 'string' && path ? (join(dirname(configPath), stripWorkspace(path).replace(/^\.\//, '')) as string) : undefined;
}

/** `dynamic`: the settings after the site's own function went over them, where that can run. */
export function buildConfig(configPath: string, files: Record<string, string>, dynamic?: { raw?: Raw; notice?: string }): SiteConfig {
  const root = dirname(configPath);
  const merged = rawConfig(configPath, files);
  const notices = merged.notices;
  const raw = dynamic?.raw ?? merged.raw;

  const get = <T>(name: string): T | undefined => raw[`${KEY}${name}`] as T | undefined;

  if (get('config.dynamicFilePath') && !dynamic?.raw) {
    notices.push(dynamic?.notice ?? 'This site builds part of its settings with JavaScript. Those changes only apply in VS Code.');
  }

  // Tags and categories moved from the settings to a small database file.
  let db: { tags?: string[]; categories?: string[] } = {};
  const dbText = files[join(root, '.frontmatter/database/taxonomyDb.json') as string];
  if (dbText) {
    db = (readJson(dbText, 'taxonomyDb.json').taxonomy as typeof db) ?? {};
  }

  const publicFolder = get<string | { path?: string; relative?: boolean }>('content.publicFolder');
  let staticFolder = stripWorkspace((typeof publicFolder === 'string' ? publicFolder : publicFolder?.path) ?? '');
  if (staticFolder.startsWith('hexo:')) {
    staticFolder = 'source';
    notices.push('Hexo post asset folders are not supported yet; images are taken from "source".');
  }

  const contentTypes = array<ContentType>(get('taxonomy.contentTypes')).filter((c) => c?.name);
  const seoTitle = Number(get('taxonomy.seoTitleLength') ?? 60);
  const seoDescription = Number(get('taxonomy.seoDescriptionLength') ?? 160);

  const zone = get<string>('global.timezone') || 'UTC';
  const timezone = typeof zone === 'string' && isTimeZone(zone) ? zone : 'UTC';
  if (timezone !== zone) {
    notices.push(`“${zone}” is not a time zone, so UTC is used. It is a name such as Europe/Brussels, under Settings → General.`);
  }
  return {
    root,
    folders: pageFolders(array(get('content.pageFolders')), array(get('content.i18n')), root, notices),
    contentTypes: contentTypes.length > 0 ? contentTypes : [DEFAULT_CONTENT_TYPE],
    fieldGroups: array(get('taxonomy.fieldGroups')),
    staticFolder: join(root, staticFolder) ?? root,
    staticRelative: typeof publicFolder === 'object' && !!publicFolder?.relative,
    fileTypes: array<string>(get('content.supportedFileTypes') ?? ['md', 'mdx', 'markdown'])
      .map((t) => t.replace(/^\./, '').toLowerCase())
      .filter((t) => ['md', 'mdx', 'markdown'].includes(t)),
    dateFormat: get<string>('taxonomy.dateFormat') || undefined,
    timezone,
    draftField: { name: 'draft', type: 'boolean', ...(get<object>('content.draftField') ?? {}) },
    tags: unique([...array<string>(db.tags), ...array<string>(get('taxonomy.tags'))]),
    categories: unique([...array<string>(db.categories), ...array<string>(get('taxonomy.categories'))]),
    customTaxonomy: array(get('taxonomy.customTaxonomy')),
    freeform: get<boolean>('panel.freeform') ?? true,
    seo: {
      titleField: get<string>('taxonomy.seoTitleField') || 'title',
      title: seoTitle,
      descriptionField: get<string>('taxonomy.seoDescriptionField') || 'description',
      description: seoDescription,
    },
    health: {
      enabled: get<boolean>('contentHealth.enabled') ?? true,
      external: get<boolean>('contentHealth.checkExternalLinks') ?? false,
      freshDays: Number(get('contentHealth.freshnessThreshold') ?? 180) || 0,
      minReadability: Number(get('contentHealth.minReadability') ?? 0) || 0,
    },
    validate: get<boolean>('validation.enabled') ?? true,
    commaSeparatedFields: array(get('taxonomy.commaSeparatedFields')),
    indentArrays: get<boolean>('taxonomy.indentArrays') ?? true,
    quoteStrings: get<boolean>('taxonomy.quoteStringValues') ?? false,
    frameworkId: get<string>('framework.id'),
    autoUpdateDate: get<boolean>('content.autoUpdateDate') ?? false,
    naming: {
      prefix: get<string>('templates.prefix') ?? '{{date|yyyy-MM-dd}}',
      fileType: get<string>('content.defaultFileType') || 'md',
      separator: get<string>('file.slugSeparator') || '-',
      preserveCasing: get<boolean>('file.preserveCasing') ?? false,
      slugTemplate: get<string>('taxonomy.slugTemplate') ?? undefined,
      slugPrefix: get<string>('taxonomy.slugPrefix') ?? '',
      slugSuffix: get<string>('taxonomy.slugSuffix') ?? '',
    },
    preview: { path: get<string>('preview.pathName') || undefined, trailingSlash: get<boolean>('preview.trailingSlash') },
    websiteHost: get<string>('website.host') || undefined,
    startCommand: get<string>('framework.startCommand') || undefined,
    sorting: array<Raw>(get('content.sorting'))
      .filter((o) => typeof o?.name === 'string' && o.name)
      .map((o, i) => ({
        id: `own-${typeof o.id === 'string' && o.id ? o.id : i}`,
        title: String(o.title || o.name),
        name: o.name as string,
        order: o.order === 'desc' ? ('desc' as const) : ('asc' as const),
        type: o.type === 'date' || o.type === 'number' ? o.type : ('string' as const),
      })),
    filters: filters(get('content.filters')),
    placeholders: array<Raw>(get('content.placeholders'))
      .filter((p) => typeof p?.id === 'string' && p.id)
      .map((p) => ({
        id: p.id as string,
        value: typeof p.value === 'string' ? p.value : '',
        ...(typeof p.script === 'string' && p.script && { script: { script: p.script, command: typeof p.command === 'string' ? p.command : undefined } }),
      })),
    git: {
      enabled: get<boolean>('git.enabled') ?? true,
      commitMessage: get<string>('git.commitMessage') || 'Synced by Front Matter',
      requiresCommitMessage: array<string>(get('git.requiresCommitMessage')),
      disabledBranches: array<string>(get('git.disableOnBranches')),
      review: typeof get('git.review') === 'boolean' ? get<boolean>('git.review') : undefined,
      submodule: {
        pull: get<boolean>('git.submodule.pull') ?? true,
        push: get<boolean>('git.submodule.push') ?? true,
        branch: get<string>('git.submodule.branch') || undefined,
        folder: get<string>('git.submodule.folder') ? stripWorkspace(get<string>('git.submodule.folder') as string) : undefined,
      },
    },
    snippets: snippets(get('content.snippets')),
    wrapSnippets: get<boolean>('snippets.wrapper.enabled'),
    ...dataFiles(array(get('data.files')), array(get('data.folders')), array(get('data.types')), root),
    dataTypes: array<Raw>(get('data.types')).flatMap((t) => (typeof t?.id === 'string' && t.id && t.schema && typeof t.schema === 'object' ? [{ id: t.id, schema: t.schema as Schema }] : [])),
    cards: readCards(get),
    scripts: scripts(array(get('custom.scripts'))),
    postScripts: scripts(array(get('custom.scripts')), true).filter((s) => s.id && s.type === 'content'),
    templatesFolder: get<boolean>('templates.enabled') === false ? '' : join(root, stripWorkspace(get<string>('templates.folder') || '.frontmatter/templates')) ?? '',
    // Only this app reads this one.
    defaultTemplate: typeof get('templates.default') === 'string' ? get<string>('templates.default') || undefined : undefined,
    mediaTypes: mediaTypes(array(get('media.contentTypes'))),
    imageRules: imageRules(get(IMAGE_RULES)),
    imageSizes: imageSizes(get(IMAGE_SIZES)),
    notices,
  };
}

/** Without the setting: folders, tags and categories, as in the extension. */
function filters(value: unknown): SiteConfig['filters'] {
  const list = Array.isArray(value) ? (value as unknown[]) : ['contentFolders', 'tags', 'categories'];
  const own = list.flatMap((f) => {
    if (typeof f === 'string') {
      return ['contentFolders', 'tags', 'categories', ''].includes(f) ? [] : [{ title: f[0].toUpperCase() + f.slice(1), name: f }];
    }
    const { name, title } = (f ?? {}) as Raw;
    return typeof name === 'string' && name ? [{ title: String(title || name), name }] : [];
  });
  return { folders: list.includes('contentFolders'), tags: list.includes('tags'), categories: list.includes('categories'), own };
}

function mediaTypes(list: Raw[]): MediaType[] {
  return list.filter((t) => Array.isArray(t?.fields)).map((t) => ({
    name: String(t.name ?? ''),
    fileTypes: Array.isArray(t.fileTypes) && t.fileTypes.length > 0 ? t.fileTypes.map((f) => String(f).replace(/^\./, '').toLowerCase()) : null,
    fields: array<Raw>(t.fields).filter((f) => typeof f?.name === 'string' && f.name && f.name !== '__proto__').map((f) => ({ name: f.name as string, title: String(f.title || f.name), single: !!f.single })),
  }));
}

/** The scripts that have a button at a field. */
export const fieldActions = (field: Field): Script[] => scripts(array(field.actions)).map((s) => ({ ...s, type: 'content', bulk: false }));

function snippets(value: unknown): Snippet[] {
  return Object.entries((value as Record<string, Raw>) ?? {})
    .filter(([, s]) => typeof s?.body === 'string' || Array.isArray(s?.body))
    .map(([name, s]) => ({
      id: name,
      title: (s.title as string) || name,
      description: (s.description as string) || undefined,
      body: Array.isArray(s.body) ? s.body.join('\n') : (s.body as string),
      fields: array<Field>(s.fields),
      openingTags: s.openingTags as string | undefined,
      closingTags: s.closingTags as string | undefined,
      isMediaSnippet: !!s.isMediaSnippet,
    }));
}

function dataFiles(files: Raw[], folders: Raw[], types: Raw[], root: string): { dataFiles: DataFile[]; dataFolders: DataFolder[] } {
  const common = (d: Raw) => ({
    id: String(d.id ?? ''),
    title: String(d.title || d.id || ''),
    labelField: (d.labelField as string) || undefined,
    schema: (d.schema ?? types.find((t) => t.id === d.type)?.schema) as Schema | undefined,
    singleEntry: !!d.singleEntry,
  });
  const at = (p: unknown) => (typeof p === 'string' && p ? join(root, stripWorkspace(p)) : null);
  return {
    dataFiles: files.flatMap((d) => {
      const file = at(d.file);
      return file ? [{ ...common(d), file, fileType: d.fileType === 'yaml' ? 'yaml' : 'json' }] : [];
    }),
    dataFolders: folders.flatMap((d) => {
      const path = at(d.path);
      return path ? [{ ...common(d), path }] : [];
    }),
  };
}

function scripts(list: Raw[], hidden = false): Script[] {
  return list
    .filter((s) => typeof s?.script === 'string' && s.script && (hidden || !s.hidden))
    .map((s) => {
      const environments = array<{ type?: string; script?: string; command?: string }>(s.environments).filter((e): e is NonNullable<Script['environments']>[number] => ['windows', 'macos', 'linux'].includes(e.type ?? '') && !!e.script && !!e.command);
      return {
        ...(typeof s.id === 'string' && s.id ? { id: s.id } : {}),
        title: String(s.title || s.script),
        script: s.script as string,
        command: (s.command || s.nodeBin) as string | undefined,
        ...(environments.length > 0 ? { environments } : {}),
        type: s.type === 'mediaFile' || s.type === 'mediaFolder' ? s.type : 'content',
        bulk: !!s.bulk,
        contentTypes: Array.isArray(s.contentTypes) ? s.contentTypes : undefined,
      };
    });
}

/** The script and command for a kind of computer. */
export function scriptFor(script: Script, platform: Platform = 'linux'): Pick<Script, 'script' | 'command'> {
  const own = script.environments?.find((e) => e.type === platform);
  return { script: own?.script ?? script.script, command: own?.command ?? script.command };
}

/** Data files from the settings, plus the ones that exist in a data folder. */
export function allDataFiles(config: SiteConfig, paths: string[]): DataFile[] {
  const listed = new Set(config.dataFiles.map((d) => d.file));
  const found = config.dataFolders.flatMap(({ path: folder, ...rest }) =>
    paths
      .filter((p) => dirname(p) === folder && /\.(json|ya?ml)$/i.test(p) && !listed.has(p))
      .map((p): DataFile => ({ ...rest, id: p, title: basename(p), file: p, fileType: /\.json$/i.test(p) ? 'json' : 'yaml' })),
  );
  return [...config.dataFiles, ...found];
}

/** The page folder a file belongs to; the most specific one when they nest. */
export function folderFor(path: string, config: SiteConfig): PageFolder | undefined {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (!config.fileTypes.includes(ext)) {
    return undefined;
  }
  return config.folders
    .filter((f) => contains(f, path))
    .sort((a, b) => b.path.split('/').length - a.path.split('/').length)[0];
}

function contains(folder: PageFolder, path: string): boolean {
  const base = folder.path;
  const dir = dirname(path);
  const wild = base.includes('*');
  const matcher = wild ? globToRegExp(base) : undefined;
  // A wildcard names folders, and like the extension each match includes its own subfolders.
  const matched = ancestors(dir).find((d) => (matcher ? matcher.test(d) : d === base));
  if (matched === undefined || (folder.excludeSubdir && !(matcher ? matcher.test(dir) : dir === base))) {
    return false;
  }
  const rel = matched ? path.slice(matched.length + 1) : path;
  return !(folder.excludePaths ?? []).some((e) => globToRegExp(e.includes('*') ? e : `${e.replace(/\/+$/, '')}/**`).test(rel));
}

function ancestors(dir: string): string[] {
  const parts = dir ? dir.split('/') : [];
  return [...parts.map((_, i) => parts.slice(0, parts.length - i).join('/')), ''];
}

function pageFolders(list: Raw[], i18n: Raw[], root: string, notices: string[]): PageFolder[] {
  const out: PageFolder[] = [];
  for (const f of list) {
    if (typeof f?.path !== 'string' || !f.path) {
      continue;
    }
    if (f.path.includes('{{')) {
      notices.push(`The folder "${f.path}" uses a placeholder and is not shown.`);
      continue;
    }
    const path = join(root, stripWorkspace(f.path));
    if (path === null) {
      notices.push(`The folder "${f.path}" is outside this site and is not shown.`);
      continue;
    }
    const folder: PageFolder = {
      title: (f.title as string) || basename(path) || 'Content',
      path,
      excludeSubdir: !!f.excludeSubdir,
      excludePaths: array(f.excludePaths),
      contentTypes: array(f.contentTypes),
      disableCreation: !!f.disableCreation,
      filePrefix: f.filePrefix as string | undefined,
      previewPath: f.previewPath as string | undefined,
      trailingSlash: f.trailingSlash as boolean | undefined,
    };
    const locales = array<{ locale: string; title?: string; path?: string }>(
      array(f.locales).length > 0 ? f.locales : i18n,
    );
    if (!f.defaultLocale || locales.length === 0) {
      out.push(folder);
      continue;
    }
    for (const l of locales) {
      if (l.locale === f.defaultLocale || l.path) {
        out.push({ ...folder, locale: l.title || languageName(l.locale) || l.locale, language: l.locale, source: path, path: join(path, l.path ?? '') ?? path, ...(l.locale !== f.defaultLocale && { translation: true }) });
      }
    }
  }
  return out;
}

export const stripWorkspace = (p: string) => p.replace('[[workspace]]', '').replace(/\\/g, '/').replace(/^\/+/, '');
const array = <T = Raw>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const unique = (v: string[]) => [...new Set(v.filter((x) => typeof x === 'string'))].sort((a, b) => a.localeCompare(b));

/** frontmatter.json is JSONC in practice: comments and trailing commas are common. */
function readJson(text: string, path: string): Raw {
  const errors: ParseError[] = [];
  const value = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0 || typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigError(`"${path}" is not valid JSON.`);
  }
  return value as Raw;
}

function addItem(raw: Raw, setting: string, item: Raw) {
  const id = ARRAY_SETTINGS[setting];
  const list = array(raw[`${KEY}${setting}`]);
  // Existing entries win, as in the extension: the project's own file is the authority.
  // Scripts often have no id; the file they run tells them apart.
  const same = (x: Raw) => (x?.[id] !== undefined ? x[id] === item[id] : x?.script !== undefined && x.script === item.script && x.title === item.title);
  if (!list.some(same)) {
    raw[`${KEY}${setting}`] = [...list, item];
  }
}

function addSnippets(raw: Raw, extra: Raw) {
  raw[`${KEY}content.snippets`] = { ...extra, ...((raw[`${KEY}content.snippets`] as Raw) ?? {}) };
}

function extend(raw: Raw, own: Raw, extra: Raw) {
  for (const [key, value] of Object.entries(extra)) {
    const setting = key.replace(KEY, '');
    if (setting in ARRAY_SETTINGS) {
      array(value).forEach((item) => addItem(raw, setting, item));
    } else if (setting === 'taxonomy.tags' || setting === 'taxonomy.categories') {
      raw[key] = unique([...array<string>(raw[key]), ...array<string>(value)]);
    } else if (setting === 'content.snippets') {
      addSnippets(raw, value as Raw);
    } else if (own[key] === undefined) {
      raw[key] = value;
    }
  }
}

/** Replace `fieldCollection` entries with the fields of the group they point at, and give a group
 *  of fields the ones it takes from elsewhere. At every depth, like `mergeFields` in the extension. */
export function expandFields(fields: Field[], config: SiteConfig): Field[] {
  // Asked for every page of the site, and the settings stay the same until they are read again.
  const done = expanded.get(config) ?? new WeakMap<Field[], Field[]>();
  expanded.set(config, done);
  const found = done.get(fields) ?? expand(fields, config, 0);
  done.set(fields, found);
  return found;
}
const expanded = new WeakMap<SiteConfig, WeakMap<Field[], Field[]>>();

function expand(fields: Field[], config: SiteConfig, depth: number): Field[] {
  return fields.flatMap((f) => {
    if (f?.type === 'fieldCollection') {
      return depth > 5 ? [] : expand(groupFields(f, config), config, depth + 1);
    }
    if (f?.type !== 'fields' && !(f?.type === 'block' && f.fields)) {
      return [f];
    }
    // A group that is inside itself ends here.
    const inner = depth > 5 ? [] : f.type === 'fields' ? groupFields(f, config) : f.fields!;
    return [inner.length > 0 ? { ...f, fields: expand(inner, config, depth + 1) } : f];
  });
}

export function groupFields(field: Field, config: SiteConfig): Field[] {
  if (field.fields?.length) {
    return field.fields;
  }
  const ids = Array.isArray(field.fieldGroup) ? field.fieldGroup : [field.fieldGroup];
  return config.fieldGroups.find((g) => ids.includes(g.id))?.fields ?? [];
}
