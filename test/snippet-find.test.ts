import { describe, expect, it } from 'vitest';
import { isRecognised, snippetAt, wrappedSnippets, wrapSnippet } from '../src/core/snippetFind';
import { renderSnippet } from '../src/core/snippets';
import type { Snippet } from '../src/core/types';

const caption: Snippet = { id: 'cap', title: 'Caption', body: '{{< caption "[[mediaUrl]]" "[[caption]]" >}}', fields: [], isMediaSnippet: true };
const quote: Snippet = { title: 'Quote', body: '<figure>\n[[&text]]\n[[#by]]<figcaption>[[by]]</figcaption>\n[[/by]]</figure>', fields: [{ name: 'text', type: 'string' }, { name: 'by', type: 'string', single: true }] };
const bold: Snippet = { title: 'Bold', body: '**[[text]]**', fields: [] };
const all = [bold, caption, quote];

describe('finding a snippet back', () => {
  it('reads what was filled in, wherever the cursor is in it', () => {
    const values = { mediaUrl: '/a.png', caption: `It's "good" <b>` };
    const made = renderSnippet(caption, values);
    const text = `Before.\n\n${made}\n\n${renderSnippet(caption, { mediaUrl: '/b.png', caption: 'B' })}\n\nAfter **this**.`;
    for (const at of [9, 20, 9 + made.length]) {
      expect(snippetAt(text, at, all)).toMatchObject({ snippet: { title: 'Caption' }, values, from: 9, to: 9 + made.length, wrapped: false });
    }
    expect(snippetAt(text, 3, all)).toBeNull();
    expect(snippetAt(text, text.length - 4, all)).toBeNull();
    // Typed by hand, without the escapes.
    expect(snippetAt('{{< caption "/a.png" "It\'s mine" >}}', 5, all)?.values).toEqual({ mediaUrl: '/a.png', caption: "It's mine" });
  });

  it('knows parts that are only there sometimes', () => {
    for (const values of [{ text: 'One\ntwo', by: 'Ann' }, { text: 'One', by: '' }]) {
      const text = renderSnippet(quote, values);
      expect(snippetAt(`x\n${text}\ny`, 15, all)?.values).toEqual(values);
      expect(isRecognised(quote, values, text, all)).toBe(true);
    }
  });

  it('knows one of only marks, when the choice is one of the choices', () => {
    const tip: Snippet = { title: 'Tip', body: '> **[[kind]]:** [[&text]]', fields: [{ name: 'kind', type: 'choice', choices: ['Note', 'Warning'] }] };
    expect(snippetAt('a\n\n> **Note:** Mind it.\n\nb', 12, [tip])).toMatchObject({ values: { kind: 'Note', text: 'Mind it.' }, from: 3, to: 23 });
    expect(snippetAt('> **Other:** Mind it.', 6, [tip])).toBeNull();
  });

  it('does not take ordinary text for one', () => {
    expect(isRecognised(bold, { text: 'a' }, '**a**', all)).toBe(false);
    expect(snippetAt('{{< caption "/a.png" >}}', 5, all)).toBeNull();
    expect(snippetAt('<figure>\nno end', 5, all)).toBeNull();
  });

  it('keeps the values in a comment, as the extension does, and nothing in them ends it', () => {
    const values = { text: `it's --> "odd" <i>` };
    const wrapped = wrapSnippet(bold, values, '**x**');
    expect(wrapped.split('\n')[0]).not.toMatch(/-->.*-->|'/);
    // How the extension reads it.
    expect(JSON.parse(wrapped.split('\n')[0].replace('<!-- FM:Snippet:Start data:', '').replace(' -->', '').replace(/'/g, '"'))).toEqual({ id: 'Bold', fields: [{ name: 'text', value: values.text }] });
    const text = `a\n${wrapped}\nb`;
    expect(snippetAt(text, text.indexOf('**x') + 2, all)).toMatchObject({ snippet: { title: 'Bold' }, values, from: 2, to: 2 + wrapped.length, wrapped: true });
    expect(wrappedSnippets(`<!-- FM:Snippet:Start data:{"id":"gone","fields":[]} -->\nx\n<!-- FM:Snippet:End -->`, all)).toMatchObject([{ name: 'gone', found: null }]);
  });
});
