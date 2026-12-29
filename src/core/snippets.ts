import Mustache from 'mustache';
import { isAudio, isPdf, isVideo } from './paths';
import type { Field, Snippet } from './types';

const tags = (s: Snippet): [string, string] => [s.openingTags || '[[', s.closingTags || ']]'];

/** The setting for “the text that is selected”. */
export const SELECTED = 'FM_SELECTED_TEXT';
/** What an image or video fills in itself, and what to call it. */
export const MEDIA_BLANKS: Record<string, string | undefined> = { __proto__: null as never, mediaUrl: 'Address', alt: 'Description', caption: 'Caption', title: 'Title', filename: 'File name', mediaWidth: 'Width', mediaHeight: 'Height' };

type Token = [string, string, number, number, Token[]?, ...unknown[]];

/** The fields to ask for: every placeholder in the order it appears, once. */
export function snippetFields(snippet: Snippet): Field[] {
  const names: string[] = [];
  const visit = (list: Token[]) => {
    for (const t of list) {
      if (t[0] === 'name' || t[0] === '&') {
        names.push(t[1]);
      } else if (t[0] === '#' || t[0] === '^') {
        visit(t[4] ?? []);
      }
    }
  };
  try {
    visit(Mustache.parse(snippet.body, tags(snippet)) as unknown as Token[]);
  } catch {
    // A placeholder that is not closed. `tryRender` says so.
  }
  return [...new Set(names)].map((name) => snippet.fields.find((f) => f.name === name) ?? { name, title: (snippet.isMediaSnippet && MEDIA_BLANKS[name]) || name, type: 'string', single: true, default: '' });
}

export function snippetDefaults(snippet: Snippet, selection: string): Record<string, string> {
  return Object.fromEntries(
    snippetFields(snippet).map((f) => {
      const value = f.default === SELECTED || (f.default === undefined && f.name === 'selection') ? selection : f.default;
      return [f.name, value === undefined || value === null ? '' : String(value)];
    }),
  );
}

/** `[[name]]` is escaped as in HTML, which keeps a quote in a caption from ending a
 *  shortcode's argument; `[[&name]]` is not. The extension does the same. */
export const renderSnippet = (snippet: Snippet, values: Record<string, string>) => Mustache.render(snippet.body, values, undefined, { tags: tags(snippet) });

/** The same, or null when a placeholder in the snippet is not closed. */
export function tryRender(snippet: Snippet, values: Record<string, string>): string | null {
  try {
    return renderSnippet(snippet, values);
  } catch {
    return null;
  }
}

/** Values that come from the image itself, so there is no need to ask. */
export const FROM_MEDIA = ['mediaUrl', 'filename', 'mediaWidth', 'mediaHeight'];

const ABOUT: Array<[(path: string) => boolean, RegExp]> = [[isVideo, /video/i], [isAudio, /audio|podcast/i], [isPdf, /pdf|download|document/i]];
/** The snippet to offer first. Sites often have one for images and one for videos. */
export function mediaSnippetFor(snippets: Snippet[], path: string): Snippet | undefined {
  const about = (s: Snippet, words: RegExp) => words.test(`${s.title} ${s.body}`);
  const words = ABOUT.find(([is]) => is(path))?.[1];
  return snippets.find((s) => (words ? about(s, words) : !about(s, /video|audio|podcast|pdf/i)));
}
