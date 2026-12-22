import Mustache from 'mustache';
import type { Field, Snippet } from './types';

// Snippets make Markdown, not HTML, and the text is only put in the editor.
const plain = { escape: String };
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
  visit(Mustache.parse(snippet.body, tags(snippet)) as unknown as Token[]);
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

export const renderSnippet = (snippet: Snippet, values: Record<string, string>) => Mustache.render(snippet.body, values, undefined, { ...plain, tags: tags(snippet) });
