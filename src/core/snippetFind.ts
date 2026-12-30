// Finding a snippet back in a text, with what was filled in, so that its form can be opened
// again. The extension writes that in a comment around it. Most snippets don't need one: the
// text itself says which it is. A comment is only added when it would not.

import Mustache from 'mustache';
import { snippetFields, tryRender } from './snippets';
import type { SiteConfig, Snippet } from './types';

export interface FoundSnippet {
  snippet: Snippet;
  values: Record<string, string>;
  from: number;
  to: number;
  /** It is between the comments of the extension. */
  wrapped: boolean;
}

type Token = [string, string, number, number, Token[]?, ...unknown[]];
type Piece = { text: string } | { name: string };

/** Further than this from the cursor nobody looks for the start of a snippet. */
const REACH = 6000;
const WRAPPED = /<!-- FM:Snippet:Start data:([^\n]*?) -->\r?\n([\s\S]*?)\r?\n?<!-- FM:Snippet:End -->/g;

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x2F;': '/', '&#x60;': '`', '&#x3D;': '=' };
const plain = (text: string) => text.replace(/&(?:amp|lt|gt|quot|#39|#x2F|#x60|#x3D);/g, (e) => ENTITIES[e]);

/** The text of a snippet in pieces, once for every way its optional parts can be there or not. */
function waysOf(snippet: Snippet): Piece[][] {
  const switches = new Set<string>();
  const collect = (list: Token[]) => list.forEach((t) => {
    if (t[0] === '#' || t[0] === '^') {
      switches.add(t[1]);
      collect(t[4] ?? []);
    }
  });
  let tokens: Token[];
  try {
    tokens = Mustache.parse(snippet.body, [snippet.openingTags || '[[', snippet.closingTags || ']]']) as unknown as Token[];
  } catch {
    return [];
  }
  collect(tokens);
  const names = [...switches];
  if (names.length > 5) {
    return [];
  }
  return Array.from({ length: 2 ** names.length }, (_, bits) => {
    const on = (name: string) => (bits & (1 << names.indexOf(name))) === 0;
    const pieces: Piece[] = [];
    const visit = (list: Token[]) => list.forEach((t) => {
      const last = pieces.at(-1);
      if (t[0] === 'text') {
        if (last && 'text' in last) {
          last.text += t[1];
        } else {
          pieces.push({ text: t[1] });
        }
      } else if (t[0] === 'name' || t[0] === '&') {
        pieces.push({ name: t[1] });
      } else if ((t[0] === '#') === on(t[1])) {
        visit(t[4] ?? []);
      }
    });
    visit(tokens);
    return pieces;
  });
}

/** A few letters, or marks enough: `**[[text]]**` would be found in every bold word. */
const isTelling = (pieces: Piece[]) => /[\p{L}\p{N}]{3,}|\S(?:\s*\S){4,}/u.test(pieces.map((p) => ('text' in p ? p.text : ' ')).join('')) && !pieces.some((p, i) => 'name' in p && pieces[i + 1] && 'name' in pieces[i + 1]);

/** The snippet when it starts exactly here, or null. */
function readAt(text: string, at: number, snippet: Snippet, pieces: Piece[]): FoundSnippet | null {
  const fields = snippetFields(snippet);
  const values: Record<string, string> = {};
  let pos = at;
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if ('text' in piece) {
      if (!text.startsWith(piece.text, pos)) {
        return null;
      }
      pos += piece.text.length;
      continue;
    }
    const next = pieces[i + 1];
    const line = (/\n|$/.exec(text.slice(pos))!).index + pos;
    const end = next && 'text' in next ? text.indexOf(next.text, pos) : line;
    const field = fields.find((f) => f.name === piece.name);
    if (end < 0 || end - at > REACH || (end > line && (field?.single || field?.type === 'choice'))) {
      return null;
    }
    const value = plain(text.slice(pos, end));
    if (field?.type === 'choice' && value && !(field.choices ?? []).some((c) => (typeof c === 'string' ? c : c?.id) === value)) {
      return null;
    }
    values[piece.name] ??= value;
    pos = end;
  }
  const source = text.slice(at, pos);
  const all = Object.fromEntries(fields.map((f) => [f.name, values[f.name] ?? '']));
  const made = tryRender(snippet, all);
  return source && made !== null && plain(made) === plain(source) ? { snippet, values: all, from: at, to: pos, wrapped: false } : null;
}

interface Data {
  id?: unknown;
  fields?: unknown;
}
function readData(text: string): Data | null {
  // The extension puts apostrophes in there that it can't read back itself.
  for (const t of [text, text.replace(/'/g, '"')]) {
    try {
      return JSON.parse(t) as Data;
    } catch {
      // The other way, or not at all.
    }
  }
  return null;
}

/** Every snippet between comments, also of one that is no longer in the settings. */
export function wrappedSnippets(text: string, snippets: Snippet[]): Array<{ from: number; to: number; name: string; found: FoundSnippet | null }> {
  return [...text.matchAll(WRAPPED)].map((m) => {
    const data = readData(m[1]);
    const [from, to] = [m.index, m.index + m[0].length];
    const snippet = snippets.find((s) => s.id === data?.id) ?? snippets.find((s) => s.title === data?.id);
    const filled = Object.fromEntries((Array.isArray(data?.fields) ? (data.fields as Array<{ name?: unknown; value?: unknown }>) : []).filter((f) => typeof f?.name === 'string').map((f) => [f.name as string, f.value === undefined || f.value === null ? '' : String(f.value)]));
    return {
      from, to, name: snippet?.title ?? String(data?.id ?? 'Snippet'),
      found: snippet ? { snippet, from, to, wrapped: true, values: Object.fromEntries(snippetFields(snippet).map((f) => [f.name, filled[f.name] ?? ''])) } : null,
    };
  });
}

/** The snippet around this place in the text. */
export function snippetAt(text: string, pos: number, snippets: Snippet[]): FoundSnippet | null {
  const wrapped = text.includes('FM:Snippet:Start') ? wrappedSnippets(text, snippets).find((w) => w.from <= pos && w.to >= pos) : undefined;
  if (wrapped) {
    return wrapped.found;
  }
  let best: { found: FoundSnippet; weight: number } | null = null;
  for (const snippet of snippets) {
    for (const pieces of waysOf(snippet)) {
      if (pieces.length === 0 || !isTelling(pieces)) {
        continue;
      }
      const weight = pieces.reduce((n, p) => n + ('text' in p ? p.text.length : 0), 0);
      if (best && weight <= best.weight) {
        continue;
      }
      const first = pieces[0];
      let at = 'text' in first ? text.lastIndexOf(first.text, pos) : text.lastIndexOf('\n', pos - 1) + 1;
      for (let tries = 0; at >= 0 && pos - at <= REACH && tries < 40; tries++) {
        const found = readAt(text, at, snippet, pieces);
        if (found && found.to >= pos) {
          best = { found, weight };
          break;
        }
        if (at === 0) {
          break;
        }
        at = 'text' in first ? text.lastIndexOf(first.text, at - 1) : text.lastIndexOf('\n', at - 2) + 1;
      }
    }
  }
  return best?.found ?? null;
}

/** With the comments of the extension around it. Nothing in the values can end the comment. */
export function wrapSnippet(snippet: Snippet, values: Record<string, string>, text: string): string {
  const data = JSON.stringify({ id: snippet.id ?? snippet.title, fields: snippetFields(snippet).map((f) => ({ name: f.name, value: values[f.name] ?? '' })) });
  return `<!-- FM:Snippet:Start data:${data.replace(/[<>']/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`)} -->\n${text}\n<!-- FM:Snippet:End -->`;
}

/** Whether the text alone is enough to open its form again. */
export function isRecognised(snippet: Snippet, values: Record<string, string>, text: string, snippets: Snippet[]): boolean {
  const found = snippetAt(text, 0, snippets);
  return found?.snippet === snippet && found.to === text.length && snippetFields(snippet).every((f) => (found.values[f.name] ?? '') === (values[f.name] ?? ''));
}

/** What goes in the page: the text, and that with comments when the site wants those, or when
 *  the form could not be opened again without them. In MDX they would be an error. */
export function forPage(snippet: Snippet, values: Record<string, string>, text: string, path: string, config: Pick<SiteConfig, 'snippets' | 'wrapSnippets'>): { text: string; wrapped?: string } {
  const without = /\.mdx$/i.test(path) || config.wrapSnippets === false || (config.wrapSnippets !== true && isRecognised(snippet, values, text, config.snippets));
  return without ? { text } : { text, wrapped: wrapSnippet(snippet, values, text) };
}
