import { describe, expect, it } from 'vitest';
import { compareTexts } from '../src/core/diff';
import { readChanges } from '../src/core/readable';

const page = (fields: string, body: string) => `---\n${fields}\n---\n\n${body}\n`;
const flat = (list: ReturnType<typeof readChanges>) => list?.map((p) => `${p.where}|${p.parts.map((x) => `${x.sign === ' ' ? '' : x.sign}${x.text}`).join('')}`);

describe('changes a writer can read', () => {
  it('says which detail changed, by its name in the form', () => {
    const before = page('title: Rye\ndraft: true\ntags: [a, b]\nsame: 1', 'Text.');
    const after = page('title: Rye bread\ndraft: false\ntags: [a, c]\nsame: 1', 'Text.');
    expect(flat(readChanges(before, after, (f) => (f === 'title' ? 'Title' : f)))).toEqual(['Title|Rye+ bread', 'draft|-On+Off', 'tags|a, -b+c']);
  });
  it('replaces a date as a whole', () => {
    expect(flat(readChanges(page('date: 2026-11-18', 'x'), page('date: 2026-12-28', 'x')))).toEqual(['date|-2026-11-18+2026-12-28']);
  });
  it('puts a paragraph under the heading it is in', () => {
    const before = page('title: x', 'Intro stays.\n\n## In the morning\n\nShape it and bake it.\n\nOne to remove.');
    const after = page('title: x', 'Intro stays.\n\nA new second one.\n\n## In the morning\n\nShape it, rest it and bake it.');
    expect(flat(readChanges(before, after))).toEqual(['|+A new second one.', 'In the morning|Shape it+, rest it and bake it.', 'In the morning|-One to remove.']);
  });
  it('keeps a block of code with empty lines as one', () => {
    const code = '```js\na();\n\nb();\n```';
    const found = readChanges(page('title: x', code), page('title: x', code.replace('b()', 'c()')))!;
    expect(found).toHaveLength(1);
    expect(found[0].parts.map((p) => p.text).join('')).toContain('a();\n\n');
  });
  it('shows all of a new page as new, and nothing when nothing changed', () => {
    const text = page('title: x', 'One.\n\nTwo.');
    expect(readChanges('', text)!.every((p) => p.parts.every((x) => x.sign === '+'))).toBe(true);
    expect(readChanges(text, text)).toEqual([]);
  });
  it('leaves front matter it can not read to the lines of the file', () => {
    expect(readChanges('---\ntitle: "x\n---\n\na', '---\ntitle: "x\n---\n\nb')).toBeNull();
  });
});

describe('where it is in the file', () => {
  it('has the lines of each paragraph and detail, in both versions', () => {
    const before = '---\ntitle: Rye\ntags:\n- a\n- b\ndraft: true\n---\n\nOne.\n\n\nTwo\nlines.\n\n```\na\n\nb\n```\n\nGone.\n';
    const after = before.replace('Rye', 'Bread').replace('- b', '- b\n- c').replace('lines.', 'rows.').replace('\nb\n', '\nc\n').replace('\nGone.\n', '');
    const [old, now] = [before.split('\n'), after.split('\n')];
    const of = (lines: string[], at?: [number, number]) => at && lines.slice(at[0] - 1, at[1]).join('\n');
    expect(readChanges(before, after)!.map((p) => [of(old, p.before), of(now, p.after)])).toEqual([
      ['title: Rye', 'title: Bread'], ['tags:\n- a\n- b', 'tags:\n- a\n- b\n- c'], ['Two\nlines.', 'Two\nrows.'], ['```\na\n\nb\n```', '```\na\n\nc\n```'], ['Gone.', undefined],
    ]);
  });
  it('numbers the lines as they are in their own version', () => {
    expect(compareTexts('a\nb\nc', 'a\nx\ny\nc').flat().map((l) => (typeof l === 'number' ? l : `${l.sign}${l.line}`))).toEqual([' 1', '-2', '+2', '+3', ' 4']);
  });
});
