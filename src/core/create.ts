// New pages: their file name, slug and starting fields. Follows the extension's
// ContentType.create, ArticleHelper.createContent and SlugHelper, so a page made here gets
// the same name and fields as one made in VS Code.

import { Document, visit } from 'yaml';
import { formatInTimeZone } from 'date-fns-tz';
import { formatDate, parseDate, tokens } from './dates';
import { isVisible } from './fields';
import { basename, dirname, extname, join } from './paths';
import { CHARACTERS, STOP_WORDS } from './slug-tables';
import type { ContentType, Field, FrontMatterData, PageFolder, Placeholder, SiteConfig } from './types';

const stem = (path: string) => basename(path).replace(/\.[^.]+$/, '');

export function slugify(title: string, separator = '-'): string {
  const words = title
    .replace(/[.,-/#!$@%^&*;:{}=\-_`'"~()+?<>]/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => !STOP_WORDS.has(w));
  return [...words.join(separator)].map((c) => CHARACTERS.get(c) ?? c).join('');
}

export function createSlug(title: string, data: FrontMatterData, path: string, config: SiteConfig, template = config.naming.slugTemplate): string {
  if (!title) {
    return '';
  }
  const { separator } = config.naming;
  if (typeof template !== 'string') {
    return slugify(title, separator);
  }
  const text = template
    .replace(/{{title}}/g, () => title.toLowerCase().replace(/\s/g, separator))
    .replace(/{{seoTitle}}/g, () => slugify(title, separator))
    .replace(/{{fileName}}/g, () => stem(path))
    .replace(/{{(sluggedFileName|slugifiedFileName)}}/g, () => slugify(stem(path), separator));
  return fieldPlaceholders(timePlaceholders(text, config), data, config);
}

export function timePlaceholders(text: string, config: SiteConfig, format = config.dateFormat, date = new Date()): string {
  const at = (f: string) => formatInTimeZone(date, config.timezone, f);
  return text
    .replace(/{{now}}/g, () => formatDate(date, undefined, { format, timezone: config.timezone }))
    .replace(/{{year}}/g, () => at('yyyy'))
    .replace(/{{month}}/g, () => at('MM'))
    .replace(/{{day}}/g, () => at('dd'))
    .replace(/{{hour12}}/g, () => at('hh'))
    .replace(/{{hour24}}/g, () => at('HH'))
    .replace(/{{ampm}}/g, () => at('aaa'))
    .replace(/{{minute}}/g, () => at('mm'));
}

/** The site's own placeholders that are a fixed text. The ones a script fills in are left. */
export function ownPlaceholders(text: string, config: SiteConfig): string {
  return config.placeholders.filter((p) => !p.script).reduce((all, p) => all.split(`{{${p.id}}}`).join(p.value), text);
}

/** What a script printed for a placeholder, read as the extension reads it: JSON, a list of
 *  lines, or a text. */
export function readPlaceholder(printed: string): unknown {
  const text = printed.trim();
  if (text.includes('{') && text.includes('}')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text.includes('\n') ? text.split(/\r?\n/) : text;
}

/** The placeholders of the site that need a script to run before a page of this type is made. */
export function scriptsNeeded(fields: Field[], config: SiteConfig): Placeholder[] {
  const texts = (list: Field[]): string[] => list.flatMap((f) => [...[f.default].flat().filter((d) => typeof d === 'string'), ...(f.type === 'fields' ? texts(f.fields ?? []) : [])]);
  const all = texts(fields);
  return config.placeholders.filter((p) => p.script && all.some((t) => t.includes(`{{${p.id}}}`)));
}

/** `{{date|yyyy-MM}}`, for the date of the page. */
export function datePlaceholders(text: string, config: SiteConfig, date = new Date()): string {
  return text.replace(/{{date\|([^}]*)}}/g, (all, format: string) => {
    try {
      return formatInTimeZone(date, config.timezone, format.trim());
    } catch {
      return all;
    }
  });
}

/** `{{fm.category}}` and `{{fm.date|format:yyyy}}`. */
export function fieldPlaceholders(text: string, data: FrontMatterData, config: SiteConfig): string {
  return text.replace(/{{fm\.([^}|]*)(?:\|\s*format:\s*'?([^}']*)'?\s*)?}}/g, (all, name: string, format?: string) => {
    const value = data[name.trim()];
    if (!value) {
      return all;
    }
    const date = format ? parseDate(value, { format: config.dateFormat, timezone: config.timezone }) : null;
    try {
      return date ? formatInTimeZone(date, config.timezone, tokens(format!.trim())) : String(value);
    } catch {
      return all;
    }
  });
}

/** Content types a page in this folder may have. */
export function typesFor(folder: PageFolder, config: SiteConfig): ContentType[] {
  const usable = config.contentTypes.filter((t) => !t.isSubContent);
  const allowed = usable.filter((t) => folder.contentTypes?.includes(t.name));
  return allowed.length > 0 ? allowed : usable;
}

/** `{{locale}}`, or `{{locale|ignore:en,nl}}` for nothing in those languages. */
const localePlaceholders = (text: string, folder: PageFolder | undefined) =>
  text.replace(/{{\s*locale\s*(?:\|\s*ignore:([^}]*))?}}/g, (_, ignore = '') => (String(ignore).split(',').some((l) => l.trim() === folder?.language) ? '' : (folder?.language ?? '')));

/** What a page is named after: its title, with the prefix the settings ask for. Throws when
 *  that gives no name. `is`: a page that is there already, which keeps its date and number. */
export function nameFor(title: string, folder: PageFolder, type: ContentType, config: SiteConfig, siblings: string[], is?: { name: string; date: Date | null; data: FrontMatterData }): string {
  const { naming } = config;
  const name = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[/?<>\\:*|"!.,;{}[\]()_+=~`@#$%^&'\x00-\x1f\x80-\x9f]/g, '')
    .trim()
    .replace(/ /g, naming.separator);
  if (!name) {
    throw new Error('Use a title with at least one letter or number.');
  }
  const cased = naming.preserveCasing ? name : name.toLowerCase();

  let prefix = type.filePrefix ?? folder.filePrefix ?? naming.prefix ?? '';
  prefix = prefix.replace(/{{filePrefix\.index(?:\|zeros:(\d+))?}}/g, (_, zeros?: string) => {
    const number = is?.name.match(/^\d+/)?.[0];
    if (number) {
      return number;
    }
    const count = siblings.filter((p) => dirname(p) === folder.path && !basename(p).includes('_index.')).length;
    return String(count + 1).padStart(Number(zeros ?? 3), '0');
  });
  const date = is?.date ?? undefined;
  prefix = localePlaceholders(ownPlaceholders(prefix, config), folder);
  prefix = datePlaceholders(timePlaceholders(is ? fieldPlaceholders(prefix, is.data, config) : prefix, config, undefined, date), config, date);
  if (prefix.includes('{{')) {
    throw new Error(`The file prefix "${prefix}" uses a placeholder that only works in VS Code.`);
  }
  return prefix ? `${prefix}${prefix.endsWith('/') ? '' : '-'}${cased}` : cased;
}

/** The path of a new page. Throws when the name can't be used. */
export function newPath(title: string, folder: PageFolder, type: ContentType, config: SiteConfig, siblings: string[]): string {
  const { naming } = config;
  const full = nameFor(title, folder, type, config, siblings);
  const ext = (type.fileType || naming.fileType).replace(/^\./, '');
  const path = join(folder.path, type.pageBundle ? `${full}/${type.defaultFileName || 'index'}.${ext}` : `${full}.${ext}`);
  if (!path) {
    throw new Error('This name can not be used.');
  }
  return path;
}

/** The fields a new page starts with. `printed`: what the scripts of placeholders gave, by id;
 *  one that gave nothing leaves its place empty. */
export function newFields(title: string, type: ContentType, path: string, config: SiteConfig, start: FrontMatterData = {}, printed: Record<string, unknown> = {}): FrontMatterData {
  const { titleField } = config.seo;
  const fill = (given: string, data: FrontMatterData, format?: string): unknown => {
    let text = ownPlaceholders(given, config);
    // Names and dates first: what a script printed is a value, not a pattern.
    text = timePlaceholders(
      text.replace(/{{title}}/g, () => title).replace(/{{slug}}/g, () => createSlug(title, data, path, config, type.slugTemplate)),
      config,
      format || config.dateFormat,
    );
    for (const { id } of config.placeholders.filter((p) => p.script)) {
      const value = printed[id] ?? '';
      if (text === `{{${id}}}`) {
        return value;
      }
      text = text.split(`{{${id}}}`).join(typeof value === 'object' ? JSON.stringify(value) : String(value));
    }
    return text;
  };
  const empty = (f: Field): unknown => {
    switch (f.type) {
      case 'draft': return config.draftField.type === 'choice' ? (type.clearEmpty ? undefined : '') : !config.draftField.invert;
      case 'choice': return f.multiple ? [] : type.clearEmpty ? undefined : '';
      case 'boolean': return type.clearEmpty ? undefined : false;
      case 'number': return type.clearEmpty ? undefined : 0;
      case 'datetime': return type.clearEmpty ? undefined : null;
      case 'list': case 'tags': case 'categories': case 'taxonomy': return type.clearEmpty ? undefined : [];
      default: return type.clearEmpty ? undefined : '';
    }
  };
  const process = (fields: Field[], data: FrontMatterData, root: boolean): FrontMatterData => {
    for (const f of fields) {
      if (f.type === 'divider' || f.type === 'heading' || !isVisible({ ...f, hidden: false }, data, fields)) {
        continue;
      }
      const set = (v: unknown) => v !== undefined && (data[f.name] = v);
      if (f.type === 'fields') {
        const inner = process(f.fields ?? [], {}, false);
        set(type.clearEmpty && Object.keys(inner).length === 0 ? undefined : inner);
      } else if (typeof f.default === 'string') {
        set(fill(f.default, data, f.dateFormat));
      } else if (Array.isArray(f.default)) {
        set(f.default.map((v) => (typeof v === 'string' ? fill(v, data, f.dateFormat) : v)));
      } else if (f.default !== undefined) {
        set(f.default);
      } else if (root && f.name === titleField) {
        set(title);
      } else {
        set(empty(f));
      }
    }
    return data;
  };
  const data = process(type.fields, { ...start }, true);
  if (type.name !== 'default') {
    data.fmContentType = type.name;
  }
  return data;
}

export function newFile(data: FrontMatterData, body: string, config: SiteConfig): string {
  const doc = new Document(data);
  visit(doc, {
    Scalar(position, node) {
      if (position !== 'key' && typeof node.value === 'string' && (config.quoteStrings || node.value === '')) {
        node.type = 'QUOTE_DOUBLE';
      }
    },
  });
  return `---\n${doc.toString({ lineWidth: 0, indentSeq: config.indentArrays, nullStr: '' }).replace(/: +$/gm, ':')}---\n\n${body}`;
}

/** Where a page is on the site. The slug in the file wins; otherwise the file name decides. */
export function previewPath(path: string, data: FrontMatterData, type: ContentType, folder: PageFolder | undefined, config: SiteConfig): string {
  const { naming, preview } = config;
  let base = (type.previewPath || folder?.previewPath || preview.path) ?? '';
  // The extension writes a fixed path in quotes when it makes one from an Astro collection.
  base = base.replace(/^'([^']*)'$/, '$1');
  const name = stem(path);
  const isIndex = name.toLowerCase() === 'index' || name === '_index';
  const title = String(data[config.seo.titleField] ?? '');

  let slug = typeof data.slug === 'string' ? data.slug : '';
  if (!slug) {
    slug = naming.slugTemplate && title
      ? createSlug(title, data, path, config)
      : !isIndex ? `${naming.slugPrefix}${name}${naming.slugSuffix}` : base ? '' : basename(dirname(path));
  }
  if (base) {
    const tokens = `/${path}`.split('/');
    const inFolder = folder && !folder.path.includes('*') ? dirname(path).slice(folder.path.length).replace(/^\//, '') : '';
    const dateField = type.fields.find((f) => f.isPublishDate) ?? type.fields.find((f) => f.type === 'datetime');
    const date = parseDate(data[dateField?.name ?? 'date'], { format: dateField?.dateFormat ?? config.dateFormat, timezone: config.timezone });
    base = timePlaceholders(ownPlaceholders(base, config), config)
      .replace(/{{pathToken\.relPath}}/g, () => inFolder)
      .replace(/{{pathToken\.(\d+)}}/g, (_, i: string) => tokens[Number(i)] ?? '')
      .replace(/{{locale\.\w+}}/g, () => folder?.locale ?? '');
    base = localePlaceholders(base, folder);
    base = datePlaceholders(fieldPlaceholders(base, data, config), config, date ?? undefined);
    if (isIndex && slug && base.replace(/\/$/, '').endsWith(slug)) {
      slug = '';
    }
  }
  const joined = `/${base}/${slug}`.replace(/\/{2,}/g, '/').replace(/(^|\/)_?index\/?$/, '$1');
  const slash = type.trailingSlash ?? folder?.trailingSlash ?? preview.trailingSlash ?? false;
  return slash && !joined.endsWith('/') && !extname(joined) ? `${joined}/` : joined;
}
