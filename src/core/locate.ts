// Where on a page something is that was clicked in a preview: in the text, or in a field. The
// preview only has what a visitor sees, so it is found again by its words.

import type { FrontMatterData } from './types';

export interface Clicked {
  /** The words of the paragraph, heading or list item. */
  text: string;
  /** How far into it the click was, in characters. */
  offset: number;
  tag?: string;
  /** For an image: its address, and its description. */
  src?: string;
  alt?: string;
}
export type Place = { field: string } | { at: { from: number; to: number }; cursor: number };

interface Word {
  word: string;
  from: number;
  to: number;
}
const wordsOf = (text: string): Word[] => [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ word: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length }));

const blank = (text: string) => text.replace(/[^\n]/g, ' ');
/** The text with everything out of the way that is not seen on the page. Places stay the same. */
export const visible = (body: string) => body
  .replace(/<!--[\s\S]*?-->/g, blank)
  .replace(/^(?:import|export)\s.*$/gm, blank)
  .replace(/^[ \t]*(?:```|~~~).*$/gm, blank)
  .replace(/^[ \t]*\[[^\]\n]+\]:.*$/gm, blank)
  .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, blank)
  .replace(/\]\([^)\n]*\)/g, blank)
  .replace(/\]\[[^\]\n]*\]/g, blank)
  // What is between quotes in a tag can be a title that is shown.
  .replace(/<\/?[a-zA-Z][^<>]*>/g, (tag) => tag.split(/("[^"]*"|'[^']*')/).map((part, i) => (i % 2 ? part : blank(part))).join(''))
  .replace(/&#?\w+;/g, blank);

interface Match {
  from: number;
  to: number;
  cursor: number;
  score: number;
  /** All that was clicked, and nothing else on those lines. */
  whole: boolean;
}

/** The longest run of words that are the same, through the word that was clicked. */
function bestMatch(words: Word[], at: number, inside: number, source: string): Match | null {
  const there = wordsOf(source);
  let best: Match | null = null;
  for (let j = 0; j < there.length; j++) {
    if (there[j].word !== words[at].word) {
      continue;
    }
    let [before, after] = [0, 0];
    while (at - before > 0 && j - before > 0 && words[at - before - 1].word === there[j - before - 1].word) {
      before++;
    }
    while (at + after < words.length - 1 && j + after < there.length - 1 && words[at + after + 1].word === there[j + after + 1].word) {
      after++;
    }
    const score = before + after + 1;
    if (best && score <= best.score) {
      continue;
    }
    const [from, to] = [there[j - before].from, there[j + after].to];
    const [start, end] = [source.lastIndexOf('\n', from - 1) + 1, source.indexOf('\n', to)];
    const whole = score === words.length && wordsOf(source.slice(start, end < 0 ? undefined : end)).length === score;
    best = { from, to, cursor: there[j].from + Math.min(inside, there[j].word.length), score, whole };
  }
  return best;
}

/** The texts in a field, also those inside a group or a list. */
const textsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(textsIn) : value && typeof value === 'object' && !(value instanceof Date) ? Object.values(value).flatMap(textsIn) : [];

/** Fewer words than this can be anywhere, so then all of it has to be the same. */
const ENOUGH = 3;

/** The name of a file, without what a build adds to it: `/_astro/loaf.Dk2x_9.webp` is `loaf`. */
function stem(address: string): string {
  let url = address;
  try {
    // An image can come through a service that makes it smaller: `/_image?href=…`.
    url = decodeURIComponent(/[?&](?:href|url)=([^&]+)/.exec(address)?.[1] ?? address);
  } catch {
    // As it is, then.
  }
  return url.split(/[?#]/)[0].split('/').at(-1)!.split('.')[0].toLowerCase();
}

export function locate(clicked: Clicked, body: string, data: FrontMatterData, titleField: string): Place | null {
  const fields = Object.entries(data).sort(([a], [b]) => Number(b === titleField) - Number(a === titleField));
  if (clicked.src) {
    const name = stem(clicked.src);
    const images = [...body.matchAll(/!\[([^\]\n]*)\]\(\s*<?([^)\s>]+)[^)\n]*\)|<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/g)];
    const same = images.filter((m) => name && stem(m[2] ?? m[3]) === name);
    // Two images can have the same name, in other folders.
    const found = same.find((m) => clicked.alt && m[1] === clicked.alt) ?? same[0] ?? images.find((m) => clicked.alt && m[1] === clicked.alt);
    if (found) {
      return { at: { from: found.index, to: found.index + found[0].length }, cursor: found.index };
    }
    const field = name && fields.find(([, value]) => textsIn(value).some((v) => /\.\w+$/.test(v) && stem(v) === name));
    if (field) {
      return { field: field[0] };
    }
    // An image a component or a snippet puts there.
    const file = name && new RegExp(`["'(/]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\w+`, 'i').exec(body);
    return file ? { at: { from: file.index + 1, to: file.index + file[0].length }, cursor: file.index + 1 } : null;
  }
  const words = wordsOf(clicked.text);
  if (words.length === 0) {
    return null;
  }
  const after = words.findIndex((w) => w.to >= clicked.offset);
  const at = after < 0 ? words.length - 1 : after;
  const inside = Math.max(0, clicked.offset - words[at].from);
  const good = (m: Match | null) => m && (m.score >= ENOUGH || m.whole) ? m : null;
  const text = good(bestMatch(words, at, inside, visible(body)));
  let field: { name: string; match: Match } | null = null;
  for (const [name, value] of fields) {
    for (const one of textsIn(value)) {
      const match = good(bestMatch(words, at, inside, one));
      if (match && (!field || match.score > field.match.score)) {
        field = { name, match };
      }
    }
  }
  // The title is often said again in the text, but the large heading is the field.
  if (field && (!text || field.match.score > text.score || (field.match.score === text.score && (clicked.tag === 'h1' || (field.match.whole && !text.whole))))) {
    return { field: field.name };
  }
  return text && { at: { from: text.from, to: text.to }, cursor: text.cursor };
}
