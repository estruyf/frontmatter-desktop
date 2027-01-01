// What could be better about a page, before it goes online. Nothing here blocks a save.

import { markdownLanguage } from '@codemirror/lang-markdown';
import { folderFor } from '../core/config';
import { previewPath } from '../core/create';
import { type Fit, fitOf } from '../core/fits';
import { parseDate } from '../core/dates';
import { asList, contentTypeFor, fieldsOfItem, isEmpty, missingRequired } from '../core/fields';
import { resolveImage } from '../core/media';
import { dirname, extname, isAudio, isMedia, isPdf, join } from '../core/paths';
import { readability, type Readability, sentencesIn, wordsIn } from '../core/readability';
import type { Field, FrontMatterData, PageFile, Site } from '../core/types';
import { summarise } from './ContentList';
import { mediaIndex } from './site';
import { writingStats } from './writing';

/** What it is about, to look at one thing for the whole site. */
export type FindingKind = 'link' | 'image' | 'alt' | 'field' | 'text' | 'alone';
export interface Finding {
  kind?: FindingKind;
  /** `bad`: visitors run into it. `warn`: worth a look. `info`: could not be decided here. */
  level: 'bad' | 'warn' | 'info';
  text: string;
  /** Where in the text it is. */
  at?: { from: number; to: number };
  /** Or the field it is about, with what it was most likely meant to be. */
  field?: string;
  fix?: { label: string; value: unknown };
}
export interface PageCheck {
  findings: Finding[];
  fit: Fit;
  reading: Readability | null;
  keywords: Array<{ word: string; missing: string[] }>;
  /** Links to other sites, each with its place. Whether they work has to be asked. */
  external: Array<{ url: string; at: { from: number; to: number } }>;
  /** The pages of the site it links to, by their path. */
  linked: string[];
}

interface Pointer {
  url: string;
  text: string;
  image: boolean;
  at: { from: number; to: number };
}

/** The links and images of a text, not those in code. */
export function pointersIn(body: string): Pointer[] {
  const out: Pointer[] = [];
  const references = new Map<string, string>();
  markdownLanguage.parser.parse(body).iterate({
    enter(node) {
      const { name, from, to } = node;
      if (name === 'LinkReference') {
        const [label, url] = [node.node.getChild('LinkLabel'), node.node.getChild('URL')];
        if (label && url) {
          references.set(body.slice(label.from + 1, label.to - 1).toLowerCase(), body.slice(url.from, url.to));
        }
        return false;
      }
      if (name === 'URL' && !/^(Link|Image)$/.test(node.node.parent?.name ?? '')) {
        out.push({ url: body.slice(from, to), text: '', image: false, at: { from, to } });
        return;
      }
      if (name !== 'Link' && name !== 'Image') {
        return;
      }
      const url = node.node.getChild('URL');
      const marks = node.node.getChildren('LinkMark');
      const text = marks.length > 1 ? body.slice(marks[0].to, marks[1].from) : '';
      const label = node.node.getChild('LinkLabel');
      const value = url ? body.slice(url.from, url.to).replace(/^<|>$/g, '') : `\u0000${(label ? body.slice(label.from + 1, label.to - 1) : text).toLowerCase()}`;
      out.push({ url: value, text, image: name === 'Image', at: { from, to } });
    },
  });
  // `[text]` without a definition is only text in brackets.
  return out.flatMap((p) => {
    const url = p.url.startsWith('\u0000') ? references.get(p.url.slice(1)) : p.url;
    return url === undefined ? [] : [{ ...p, url: url.replace(/^<|>$/g, '') }];
  });
}

const decoded = (url: string) => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
};
const plain = (address: string) => decoded(address).split(/[?#]/)[0].toLowerCase().replace(/(\/index)?(\.html?)?\/*$/, '') || '/';

const known = new WeakMap<PageFile[], { site: Site; addresses: Map<string, string>; folders: Set<string>; paths: Set<string> }>();
/** The addresses of all pages, and the parts of the site they are in. */
function addressesOf(site: Site) {
  let found = known.get(site.pages);
  if (!found || found.site.config !== site.config) {
    const addresses = new Map<string, string>([['/', '']]);
    const folders = new Set<string>();
    for (const page of site.pages) {
      const { data } = summarise(page, site);
      try {
        const address = plain(previewPath(page.path, data, contentTypeFor(data, page.path, site.config), folderFor(page.path, site.config), site.config));
        addresses.set(address, page.path);
        folders.add(address.slice(0, address.lastIndexOf('/')));
      } catch {
        // A page with fields that make no address.
      }
    }
    folders.delete('');
    found = { site, addresses, folders, paths: new Set(site.pages.map((p) => p.path)) };
    known.set(site.pages, found);
  }
  return found;
}

/** The pages that are chosen in fields. */
function relatedPages(site: Site, fields: Field[], data: FrontMatterData): string[] {
  return fields.flatMap((f) => {
    const values = [data[f.name]].flat();
    if (f.type === 'fields' || f.type === 'block') {
      return values.flatMap((v) => (v && typeof v === 'object' ? relatedPages(site, fieldsOfItem(f, v as FrontMatterData, site.config) ?? f.fields ?? [], v as FrontMatterData) : []));
    }
    if (f.type !== 'contentRelationship') {
      return [];
    }
    const { paths, addresses } = addressesOf(site);
    return values.flatMap((v) => {
      const value = typeof v === 'string' ? v.replace(/^\//, '') : '';
      const path = [value, join(site.config.root, value) ?? ''].find((p) => paths.has(p));
      return path ? [path] : value ? [...addresses].filter(([a]) => a.endsWith(`/${value.toLowerCase()}`)).map(([, p]) => p) : [];
    });
  });
}

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

export function checkPage(site: Site, path: string, data: FrontMatterData, body: string, uploads: string[] = [], now = Date.now()): PageCheck {
  const { config } = site;
  const type = contentTypeFor(data, path, config);
  const findings: Finding[] = [];
  const nameOf = (field: string) => type.fields.find((f) => f.name === field)?.title || field;
  const say = (level: Finding['level'], text: string, at?: Finding['at'], field?: string, kind: FindingKind = field ? 'field' : 'text') => findings.push({ level, text, at, kind, ...(field && { field }) });

  const missing = missingRequired(type.fields, data);
  if (missing.length > 0) {
    say('bad', `Still empty, but required: ${missing.join(', ')}.`, undefined, type.fields.find((f) => missingRequired([f], data).length > 0)?.name);
  }
  const fit = fitOf(data, path, config);
  if (fit.unknown) {
    say('warn', `This page asks for the page type “${fit.unknown}”, which this site doesn’t have. It gets the fields of “${type.name}”.`, undefined, undefined, 'field');
  }
  for (const { title, text, field, fix } of fit.misfits) {
    // A correction inside a group is done at the field itself.
    findings.push({ level: 'warn', kind: 'field', text: `${title}: ${text}`, field, ...(fix && type.fields.some((f) => f.name === field && (f.title || f.name) === title) ? { fix } : {}) });
  }
  const { titleField, descriptionField } = config.seo;
  for (const [field, limit] of [[titleField, config.seo.title], [descriptionField, config.seo.description]] as const) {
    const value = data[field];
    if (isEmpty(value)) {
      if (!missing.includes(nameOf(field)) && type.fields.some((f) => f.name === field)) {
        say('warn', `“${nameOf(field)}” is empty. Search engines show it.`, undefined, field);
      }
    } else if (limit > 0 && String(value).length > limit) {
      say('warn', `“${nameOf(field)}” has ${String(value).length} characters. Search engines show about ${limit}.`, undefined, field);
    }
  }

  const { headings, prose, locate, words } = writingStats(body);
  headings.forEach((h, i) => {
    const at = { from: h.from, to: h.from };
    if (h.level === 1 && !isEmpty(data[titleField])) {
      say('warn', `“${short(h.title)}” is a heading of level 1. The title of the page is that already.`, at);
    } else if (i > 0 && h.level > headings[i - 1].level + 1) {
      say('warn', `“${short(h.title)}” skips a level: from ${headings[i - 1].level} to ${h.level}.`, at);
    }
  });

  const media = mediaIndex(site);
  const exists = (p: string) => media.has(p) || uploads.includes(p);
  const site_ = config.websiteHost?.replace(/\/$/, '').toLowerCase();
  const external = new Map<string, { url: string; at: Pointer['at'] }>();
  let index: ReturnType<typeof addressesOf> | undefined;
  const linked = new Set<string>();
  for (const { url: given, text, image, at } of pointersIn(body)) {
    let url = given.trim();
    if (image && !text.trim()) {
      say('warn', `This image has no description for people who can’t see it: ${short(decoded(url))}`, at, undefined, 'alt');
    }
    if (site_ && (url.toLowerCase() === site_ || url.toLowerCase().startsWith(`${site_}/`))) {
      url = url.slice(site_.length) || '/';
    }
    if (/^(https?:)?\/\//i.test(url)) {
      const full = url.startsWith('//') ? `https:${url}` : url;
      if (!image && URL.canParse(full) && !external.has(full)) {
        external.set(full, { url: full, at });
      }
      continue;
    }
    // Other schemes, and values a template fills in.
    if (!url || /^[a-z][a-z\d+.-]*:/i.test(url) || /[{}<>$]|%7b/i.test(url)) {
      continue;
    }
    if (url.startsWith('#')) {
      const anchor = decoded(url.slice(1)).toLowerCase();
      if (anchor && !headings.some((h) => h.anchor === anchor) && !new RegExp(`(?:id|name)=["']?${anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b|\\{#${anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}`, 'i').test(body)) {
        say('warn', `There is no heading for the link to ${short(url)} on this page.`, at, undefined, 'link');
      }
      continue;
    }
    const file = decoded(url.split(/[?#]/)[0]);
    if (image || isMedia(file)) {
      if (isMedia(file) && !resolveImage(url, path, config, exists)) {
        // An alias such as `@images/` is something only the site itself can follow.
        if (!image && (isAudio(file) || isPdf(file))) {
          // The site can make one by itself, or send visitors on.
          say('info', `This file is not under Media, so check the link yourself: ${short(file)}`, at, undefined, 'link');
          continue;
        }
        say(/^[@~]/.test(file) ? 'info' : 'bad', /^[@~]/.test(file) ? `This image can’t be checked here: ${short(file)}` : `This image is not in the site: ${short(file)}`, at, undefined, 'image');
      }
      continue;
    }
    index ??= addressesOf(site);
    const extension = extname(file);
    if (/^(md|mdx|markdown)$/.test(extension)) {
      const target = file.startsWith('/') ? join(config.root, file) : join(dirname(path), file);
      if (!target || !index.paths.has(target)) {
        say('bad', `The page this links to is not there: ${short(file)}`, at, undefined, 'link');
      } else {
        linked.add(target);
      }
      continue;
    }
    if (extension && !/^html?$/.test(extension)) {
      // Another kind of file, such as a ZIP: those are not in the list of files here.
      continue;
    }
    let address = file;
    if (!file.startsWith('/')) {
      const own = previewPath(path, data, type, folderFor(path, config), config);
      address = `/${join(own.endsWith('/') ? own.slice(1, -1) : dirname(own.slice(1)), file) ?? ''}`;
    }
    address = plain(address);
    const target = index.addresses.get(address);
    if (target) {
      linked.add(target);
    }
    if (target === undefined) {
      const near = index.folders.has(address.slice(0, address.lastIndexOf('/')));
      say(near ? 'bad' : 'info', near ? `You have no page at this address: ${short(file)}` : `Not one of your pages, so check it yourself: ${short(file)}`, at, undefined, 'link');
    }
  }

  const { health } = config;
  const reading = readability(prose);
  if (reading && health.minReadability > 0 && reading.score < health.minReadability) {
    say('warn', `The reading score is ${reading.score}. Your site asks for ${health.minReadability}.`);
  }
  const long = sentencesIn(prose).filter((s) => wordsIn(s.text).length > 35);
  for (const { text, from, to } of long.slice(0, 5)) {
    say('warn', `A sentence of ${wordsIn(text).length} words: “${short(text, 50)}”`, locate(from, to));
  }
  if (long.length > 5) {
    say('warn', `And ${long.length - 5} more sentences of over 35 words.`);
  }
  const dates = [type.fields.find((f) => f.isModifiedDate), type.fields.find((f) => f.isPublishDate) ?? type.fields.find((f) => f.type === 'datetime')]
    .flatMap((f) => (f ? [parseDate(data[f.name], { format: f.dateFormat ?? config.dateFormat, timezone: config.timezone })?.getTime() ?? 0] : []));
  const days = Math.floor((now - Math.max(0, ...dates)) / 86_400_000);
  if (health.freshDays > 0 && Math.max(0, ...dates) > 0 && days > health.freshDays) {
    say('info', `Last changed ${days} days ago. Is it still right?`);
  }

  const has = (where: unknown, word: string) => typeof where === 'string' && where.toLowerCase().includes(word);
  const first = body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^[#!<>|\-*+`:]|^\d+\./.test(p)) ?? '';
  const keywords = asList(data.keywords).map((word) => {
    const w = word.toLowerCase();
    const slug = String(data.slug ?? '') || previewPath(path, data, type, folderFor(path, config), config);
    const places: Array<[string, boolean]> = [
      ['title', has(data[titleField], w)], ['description', has(data[descriptionField], w)],
      ['address', has(slug, w) || has(slug, w.replace(/\s+/g, '-'))],
      ['headings', headings.some((h) => has(h.title, w))], ['first paragraph', has(first, w)], ['text', has(prose, w)],
    ];
    return { word, missing: places.filter(([, is]) => !is).map(([name]) => name) };
  });
  if (words === 0) {
    say('info', 'There is no text yet.');
  }
  const order = { bad: 0, warn: 1, info: 2 };
  return { fit, findings: findings.sort((a, b) => order[a.level] - order[b.level]), reading, keywords, external: [...external.values()], linked: [...linked, ...relatedPages(site, type.fields, data)] };
}
