import { describe, expect, it } from 'vitest';
import type { SettingsSource } from '../src/core/dataForm';
import { readSettings, snippetFrom, SNIPPETS } from '../src/core/settings';
import { addSnippet, blanksOf, changeSnippet, filledPieces, forgetSnippet, formFrom, formOf, newBlank, piecesOf, placeOfSnippet, problemsIn, readBody, type SnippetForm, snippetOf, startsFor, tagFor, withoutBlank, writeBody } from '../src/core/snippetForm';
import { renderSnippet, snippetDefaults, tryRender } from '../src/core/snippets';

const source = (text: string, path = 'frontmatter.json', split = false): SettingsSource => ({ path, text, split, raw: readSettings(text)! });
const SETTINGS = `{
  // Shared
  "${SNIPPETS}": {
    "Tip": {
      "description": "A tip",
      "body": ["> **[[kind]]:** [[&selection]]"], // one line
      "fields": [
        { "name": "kind", "title": "Kind", "type": "choice", "choices": ["Tip", { "id": "warn", "title": "Warning" }], "default": "Tip" },
        { "name": "selection", "title": "Text", "type": "string", "default": "FM_SELECTED_TEXT" }, // what is selected
        { "name": "unused", "title": "Later", "type": "string" }
      ],
      "sourcePath": "x"
    }
  }
}
`;
const tip = () => snippetFrom(readSettings(SETTINGS)!, 'Tip');
const place = (text = SETTINGS, title = 'Tip') => placeOfSnippet([source(text)], title)!;
const added = (form: SnippetForm, text = '{}\n') => {
  const next = readSettings(addSnippet([source(text)], form).text)!;
  return snippetFrom(next, form.title);
};

describe('a snippet as a form', () => {
  it('changes nothing when nothing is changed', () => {
    expect(changeSnippet(place(), formOf(tip()), tip())).toBe(SETTINGS);
  });

  it('changes only the lines that are about it', () => {
    const form = formOf(tip());
    form.blanks[0].start = 'warn';
    form.title = 'Hint';
    expect(changeSnippet(place(), form, tip())).toBe(SETTINGS.replace('"Tip": {', '"Hint": {').replace('"default": "Tip"', '"default": "warn"'));
    const described = { ...formOf(tip()), description: '', media: true };
    const next = changeSnippet(place(), described, tip());
    expect(next).not.toContain('A tip');
    expect(next).toContain('// one line');
    expect(snippetFrom(readSettings(next)!, 'Tip').isMediaSnippet).toBe(true);
  });

  it('keeps the id of a choice, and a field that was never in the text', () => {
    const form = formOf(tip());
    form.blanks[0].choices = [...form.blanks[0].choices, 'Note'];
    const next = snippetFrom(readSettings(changeSnippet(place(), form, tip()))!, 'Tip');
    expect(next.fields[0].choices).toEqual(['Tip', { id: 'warn', title: 'Warning' }, 'Note']);
    const gone = withoutBlank(formOf(tip()), blanksOf(formOf(tip()))[0]);
    const less = snippetFrom(readSettings(changeSnippet(place(), gone, tip()))!, 'Tip');
    expect(less.fields.map((f) => f.name)).toEqual(['selection', 'unused']);
    // The words it started with are still there.
    expect(less.body).toBe('> **Tip:** [[&selection]]');
  });

  it('names what is new after its title, and never twice the same', () => {
    let form: SnippetForm = { title: 'Card', description: '', body: '', media: false, blanks: [] };
    for (const title of ['Who said it', 'Who said it', 'Selection', '名前']) {
      const blank = { ...newBlank('text', form), title };
      form = { ...form, body: `${form.body}${tagFor(blank.name, form.body)}\n`, blanks: [...form.blanks, blank] };
    }
    expect(problemsIn(form, [])).toEqual([]);
    const snippet = added(form);
    expect(snippet.fields.map((f) => f.name)).toEqual(['whoSaidIt', 'whoSaidIt2', 'selection2', 'text']);
    expect(snippet.body).toBe('[[&whoSaidIt]]\n[[&whoSaidIt2]]\n[[&selection2]]\n[[&text]]\n');
    expect(snippet.fields[0]).toEqual({ name: 'whoSaidIt', title: 'Who said it', type: 'string', single: true });
  });

  it('gives a text other marks when the usual ones would run into it', () => {
    const body = readBody('![') + readBody('[[alt]]') + readBody('](') + readBody('[[&mediaUrl]]') + ')';
    expect(writeBody(body)).toEqual({ body: '![<%alt%>](<%&mediaUrl%>)', tags: ['<%', '%>'] });
    const snippet = added({ title: 'Image', description: '', body, media: true, blanks: [] });
    expect(renderSnippet(snippet, { alt: 'Bread', mediaUrl: '/a.png' })).toBe('![Bread](/a.png)');
    expect(formOf(snippet).body).toBe(body);
    // Brackets of the text itself are left alone.
    expect(writeBody(readBody('[[&a]]') + ' and [[Wiki page]]')!.tags).toEqual(['<%', '%>']);
  });

  it('keeps a snippet’s own marks, spaces and parts', () => {
    const own = { title: 'Talk', body: '{{#where}}In {{ where }}{{/where}} {{{link}}} [[x]]', fields: [], openingTags: '{{', closingTags: '}}' };
    const form = formOf(own);
    expect(piecesOf(form.body).filter((p) => p.name).map((p) => [p.name, p.part])).toEqual([['where', 'if'], ['where', undefined], ['where', 'end'], ['link', undefined]]);
    const text = `{ "${SNIPPETS}": { "Talk": ${JSON.stringify({ ...own, title: undefined })} } }`;
    expect(changeSnippet(place(text, 'Talk'), form, own)).toBe(text);
    expect(snippetFrom(readSettings(changeSnippet(place(text, 'Talk'), { ...form, body: `${form.body}!` }, own))!, 'Talk').body).toBe(`${own.body}!`);
    expect(renderSnippet(snippetOf(form), { where: 'Gent', link: '<a>' })).toBe('In Gent <a> [[x]]');
  });

  it('writes a value between quotes so that it can’t end them', () => {
    expect(tagFor('caption', '{{< x "')).toBe(readBody('[[caption]]'));
    expect(tagFor('caption', '"a" ')).toBe(readBody('[[&caption]]'));
    expect(tagFor('mediaUrl', 'src="')).toBe(readBody('[[&mediaUrl]]'));
  });

  it('says what is not right', () => {
    expect(problemsIn({ title: ' ', description: '', body: '', media: false, blanks: [] }, [])).toHaveLength(2);
    expect(problemsIn({ title: 'Tip', description: '', body: readBody('[[#a]] x'), media: false, blanks: [] }, ['Tip'])).toHaveLength(2);
    const form = { title: 'A', description: '', body: readBody('[[&blank1]]'), media: false, blanks: [newBlank('choice', { blanks: [], body: '' } as never)] } as SnippetForm;
    expect(problemsIn(form, [])).toHaveLength(2);
  });

  it('finds the file a snippet is in', () => {
    const main = source('{}\n');
    const shared = source(SETTINGS, 'config/snippets.json');
    const file = source('{ "title": "Aside", "body": "x" }', '.frontmatter/config/content/snippets/note.json', true);
    const all = [main, shared, file];
    expect(placeOfSnippet(all, 'Tip')!.source.path).toBe('config/snippets.json');
    expect(placeOfSnippet(all, 'Nope')).toBeNull();
    expect(addSnippet(all, { ...formOf(tip()), title: 'Two' }).path).toBe('config/snippets.json');
    const aside = placeOfSnippet(all, 'Aside')!;
    const before = { title: 'Aside', body: 'x', fields: [] };
    expect(changeSnippet(aside, { ...formOf(before), title: 'By the way', body: 'y' }, before)).toBe('{ "title": "By the way", "body": "y" }');
    expect(readSettings(forgetSnippet(place()))).toEqual({ [SNIPPETS]: {} });
  });

  it('has things to start from that work', () => {
    for (const start of [...startsFor('astro'), ...startsFor('hugo')]) {
      const form = formFrom(start);
      expect(problemsIn(form, []), start.title).toEqual([]);
      const snippet = added(form);
      expect(tryRender(snippet, snippetDefaults(snippet, 'words')), start.title).not.toBeNull();
      expect(formOf(snippet).body).toBe(form.body);
    }
  });

  it('says which parts of the text were filled in, and which are still to do', () => {
    const image = snippetFrom({ [SNIPPETS]: { Image: { body: '{{< caption-new "[[&mediaUrl]]" "[[caption]]" >}}', isMediaSnippet: true } } }, 'Image');
    expect(filledPieces(image, { mediaUrl: '', caption: 'A "loaf"' })).toEqual([
      { text: '{{< caption-new "' }, { text: '', name: 'mediaUrl' }, { text: '" "' }, { text: 'A &quot;loaf&quot;', name: 'caption' }, { text: '" >}}' },
    ]);
    const optional = snippetFrom({ [SNIPPETS]: { Link: { body: 'a[[#to]] to [[{to}]][[/to]][[^to]] nowhere[[/to]]' } } }, 'Link');
    expect(filledPieces(optional, { to: '' })).toEqual([{ text: 'a nowhere' }]);
    expect(filledPieces(optional, { to: 'b' })).toEqual([{ text: 'a to ' }, { text: 'b', name: 'to' }]);
    expect(filledPieces({ ...optional, body: '[[#to]]' }, {})).toBeNull();
    // Always the same text as the one that is used, for every one to start from.
    for (const start of [...startsFor('hugo'), ...startsFor('astro')]) {
      const snippet = snippetOf(formFrom(start));
      const values = snippetDefaults(snippet, 'words');
      expect(filledPieces(snippet, values)!.map((p) => p.text).join(''), start.title).toBe(tryRender(snippet, values));
      expect(filledPieces(snippet, values)!.some((p) => p.name), start.title).toBe(true);
    }
  });

  it('a text called “selection” starts empty', () => {
    const form = formOf(tip());
    form.blanks[1].kind = 'text';
    const next = snippetFrom(readSettings(changeSnippet(place(), form, tip()))!, 'Tip');
    expect(snippetDefaults(next, 'words').selection).toBe('');
  });
});
