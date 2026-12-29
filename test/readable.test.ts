import { describe, expect, it } from 'vitest';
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
