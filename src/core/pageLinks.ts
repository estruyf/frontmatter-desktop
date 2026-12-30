// Where a page or a data file points at another page, by its address on the site or by its
// file, and how those follow when that page gets another name. Found by the ways it can be
// written and not by the syntax, as for images: a link can be in Markdown, in a shortcode, in
// a component or in a field.

import { folderFor } from './config';
import { previewPath } from './create';
import { contentTypeFor, isEmpty } from './fields';
import { parseFile, updateFile } from './frontmatter';
import { basename, dirname, isInside, join, relative } from './paths';
import type { Field, FrontMatterData, SiteConfig } from './types';

/** One page: where its file was and is, and the address that goes with each. */
export interface PageMove {
  from: string;
  to: string;
  /** Without a slash at the end. Empty when it has none that can be linked to. */
  before: string;
  after: string;
  /** What a field that keeps the slug of another page has. */
  slugBefore: string;
  slugAfter: string;
  type: string;
}

const bare = (address: string) => address.replace(/\/+$/, '');
const addressIn = (data: FrontMatterData, path: string, config: SiteConfig) => {
  try {
    return bare(previewPath(path, data, contentTypeFor(data, path, config), folderFor(path, config), config));
  } catch {
    // A page with fields that make no address.
    return '';
  }
};
export const addressOfPage = (text: string, path: string, config: SiteConfig) => addressIn(parseFile(text).data, path, config);
/** As a field for another page keeps it. */
const slugOf = (data: FrontMatterData, path: string) => (typeof data.slug === 'string' && data.slug ? data.slug : /^_?index\./.test(basename(path)) ? basename(dirname(path)) : basename(path).replace(/\.[^.]+$/, ''));

export function pageMove(text: string, from: string, to: string, config: SiteConfig): PageMove {
  const { data } = parseFile(text);
  return { from, to, before: addressIn(data, from, config), after: addressIn(data, to, config), slugBefore: slugOf(data, from), slugAfter: slugOf(data, to), type: contentTypeFor(data, from, config).name };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const encoded = (path: string) => path.split('/').map((p) => (p === '.' || p === '..' ? p : encodeURIComponent(p))).join('/');
/** Where an address can begin: in a link, in quotes, or as the value of a field. In the middle of
 *  a sentence, "/about" is only a word. */
const START = '(?<=[("\'=<]|:[ \\t]|^[ \\t]*-[ \\t])';

/** The text with every link to these pages pointing at where they are now, and how many there were. */
export function repointPages(text: string, file: string, moves: PageMove[], config: SiteConfig): { text: string; count: number } {
  const host = config.websiteHost ? bare(config.websiteHost) : '';
  const [files, addresses, full] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  const both = (map: Map<string, string>, from: string, to: string) => {
    for (const [a, b] of [[from, to], [encoded(from), encoded(to)]]) {
      if (!map.has(a)) {
        map.set(a, b);
      }
    }
  };
  for (const m of moves) {
    both(files, `/${m.from}`, `/${m.to}`);
    if (config.root && isInside(config.root, m.from) && isInside(config.root, m.to)) {
      both(files, `/${m.from.slice(config.root.length + 1)}`, `/${m.to.slice(config.root.length + 1)}`);
    }
    const near = (path: string) => relative(dirname(file), path).replace(/^\.\//, '');
    const [a, b] = [near(m.from), near(m.to)];
    both(files, a, b);
    if (!a.startsWith('../')) {
      both(files, `./${a}`, b.startsWith('../') ? b : `./${b}`);
    }
    if (m.before && m.after) {
      both(addresses, m.before, m.after);
      if (host) {
        both(full, host + m.before, host + m.after);
      }
    }
  }
  let count = 0;
  const swap = (input: string, map: Map<string, string>, start: string, end: string) => {
    if (map.size === 0) {
      return input;
    }
    const any = [...map.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
    return input.replace(new RegExp(`${start}(?:${any})${end}`, 'gm'), (found) => {
      count++;
      return map.get(found)!;
    });
  };
  // Not the start of a longer address: `/blog/bread` is also the start of `/blog/bread/rolls`.
  const end = '(?!/?[\\w%~-]|/?\\.\\w)';
  let next = swap(text, files, START, '(?![\\w%/-]|\\.\\w)');
  next = swap(next, full, '(?<![\\w./%@~-])', end);
  next = swap(next, addresses, START, end);
  const fields = repointSlugs(next, file, moves, config);
  return { text: fields.text, count: count + fields.count };
}

/** Fields that keep only the slug of a page. Those are words like any other, so it is the page
 *  type that says which ones they are. */
function repointSlugs(text: string, file: string, moves: PageMove[], config: SiteConfig): { text: string; count: number } {
  const bySlug = moves.filter((m) => m.slugBefore);
  const keeps = (f: Field): boolean => (f.type === 'contentRelationship' && f.contentTypeValue === 'slug') || !!f.fields?.some(keeps);
  if (bySlug.length === 0 || !config.contentTypes.some((t) => t.fields?.some(keeps))) {
    return { text, count: 0 };
  }
  const { data, body, editable } = parseFile(text);
  let count = 0;
  const swap = (value: unknown, f: Field): unknown => {
    if (Array.isArray(value)) {
      return value.map((v) => swap(v, f));
    }
    const move = bySlug.find((m) => m.slugBefore === value && (!f.contentTypeName || f.contentTypeName === m.type));
    count += move && move.slugAfter !== value ? 1 : 0;
    return move ? move.slugAfter : value;
  };
  const isGroup = (v: unknown): v is FrontMatterData => !!v && typeof v === 'object' && !Array.isArray(v);
  const inside = (fields: Field[], values: FrontMatterData): FrontMatterData => Object.fromEntries(Object.entries(values).map(([name, value]) => {
    const f = fields.find((x) => x.name === name && keeps(x));
    return [name, !f || isEmpty(value) ? value : f.type === 'fields' ? (isGroup(value) ? inside(f.fields ?? [], value) : value) : f.type === 'block' ? (Array.isArray(value) ? value.map((v) => (isGroup(v) ? inside(f.fields ?? [], v) : v)) : value) : swap(value, f)];
  }));
  const next = editable ? inside(contentTypeFor(data, file, config).fields, data) : data;
  if (count === 0) {
    return { text, count: 0 };
  }
  const changes = Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(data[k])));
  try {
    return { text: updateFile(text, changes, body, config), count };
  } catch {
    // One that can't be written safely stays, and the check of the page says so.
    return { text, count: 0 };
  }
}

/** How often a text points at a page. */
export const linksTo = (text: string, file: string, page: PageMove, config: SiteConfig) => {
  // Its slug has to change to be counted.
  const other = { ...page, slugAfter: `${page.slugBefore}\u0000` };
  return repointPages(text, file, [page], config).count + repointSlugs(text, file, [other], config).count;
};

/** The text of a page that is in another folder now: what it points at from its own folder, with
 *  the way there from the new one. `along`: what is in this folder has moved too. */
export function rebase(text: string, from: string, to: string, along: string, exists: (path: string) => boolean): { text: string; count: number } {
  let count = 0;
  const [before, after] = [dirname(from), dirname(to)];
  if (before === after) {
    return { text, count };
  }
  // With ./ or ../ anywhere it can be, and a name alone only in a Markdown link.
  const out = text.replace(new RegExp(`${START}\\.\\.?/[^\\s"'()<>\\]}|]+|(?<=\\]\\()[\\w%][^\\s"'()<>:]*\\.\\w+`, 'gm'), (found) => {
    const [, path, rest] = /^([^?#]*)(.*)$/.exec(found)!;
    let plain = path;
    try {
      plain = decodeURIComponent(path);
    } catch {
      // Then it is not encoded.
    }
    const target = join(before, plain);
    if (!target || target === from || (along && isInside(along, target)) || !exists(target)) {
      return found;
    }
    const way = relative(after, target).replace(/^\.\//, '');
    count++;
    return (path.startsWith('.') && !way.startsWith('../') ? './' : '') + (plain === path ? way : encoded(way)) + rest;
  });
  return { text: out, count };
}
