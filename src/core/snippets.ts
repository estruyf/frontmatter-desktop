import Mustache from 'mustache';
import type { Field, Snippet } from './types';

const tags = (s: Snippet): [string, string] => [s.openingTags || '[[', s.closingTags || ']]'];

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
  return [...new Set(names)].map((name) => snippet.fields.find((f) => f.name === name) ?? { name, title: name, type: 'string', single: true, default: '' });
}

export function snippetDefaults(snippet: Snippet, selection: string): Record<string, string> {
  return Object.fromEntries(
    snippetFields(snippet).map((f) => {
      const value = f.default === 'FM_SELECTED_TEXT' || (f.default === undefined && f.name === 'selection') ? selection : f.default;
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

/** The snippet to offer first. Sites often have one for images and one for videos. */
export function mediaSnippetFor(snippets: Snippet[], video: boolean): Snippet | undefined {
  const forVideo = (s: Snippet) => /video/i.test(`${s.title} ${s.body}`);
  return snippets.find((s) => forVideo(s) === video);
}
