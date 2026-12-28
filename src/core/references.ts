// Where a page or a data file points at an image, in any syntax: Markdown, front matter, a
// shortcode or a component. Found by the ways its address can be written, not by the syntax.

import { dirname, isInside, relative } from './paths';
import type { SiteConfig } from './types';

const encoded = (value: string) => value.split('/').map((p) => encodeURIComponent(p)).join('/');
/** As `imageMarkdown` writes it. */
const light = (value: string) => value.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

/** Every way to write the address of an image in a file, in an order that is the same for each image. */
function spellings(file: string, image: string, config: Pick<SiteConfig, 'staticFolder' | 'root' | 'websiteHost'>): string[] {
  const plain: Array<string | null> = [];
  for (const base of [config.staticFolder, config.root]) {
    const inner = isInside(base, image) ? image.slice(base ? base.length + 1 : 0) : null;
    const host = config.websiteHost?.replace(/\/$/, '');
    plain.push(inner && host ? `${host}/${inner}` : null, inner && `/${inner}`, inner);
  }
  const near = relative(dirname(file), image).replace(/^\.\//, '');
  plain.push(`./${near}`, near);
  return plain.flatMap((p) => (p === null ? ['', '', ''] : [p, light(p), encoded(p)]));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with every mention of the image at `from` pointing at `to`, and how many there were. */
export function repoint(text: string, file: string, from: string, to: string, config: Pick<SiteConfig, 'staticFolder' | 'root' | 'websiteHost'>): { text: string; count: number } {
  const [old, next] = [spellings(file, from, config), spellings(file, to, config)];
  const by = new Map<string, string>();
  old.forEach((o, i) => o && !by.has(o) && by.set(o, next[i] || next[1]));
  // The longest first: `/images/a.png` is also the end of the address on the site.
  const any = [...by.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
  let count = 0;
  // Not a part of another name or path. After it can come a size, a title or a quote.
  const out = text.replace(new RegExp(`(?<![\\w./%@~-])(?:${any})(?![\\w%/-]|\\.\\w)`, 'g'), (found) => {
    count++;
    return by.get(found)!;
  });
  return { text: out, count };
}

export const mentions = (text: string, file: string, image: string, config: Pick<SiteConfig, 'staticFolder' | 'root' | 'websiteHost'>) => repoint(text, file, image, image, config).count;
