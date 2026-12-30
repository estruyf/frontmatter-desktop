import { describe, expect, it } from 'vitest';
import { addChoice } from '../src/core/choices';
import { buildConfig } from '../src/core/config';
import { newFields } from '../src/core/create';
import type { SettingsSource } from '../src/core/dataForm';
import { missingRequired } from '../src/core/fields';
import { addressProblem, colorProblem } from '../src/core/fieldRules';
import { fitOf, misfitOf } from '../src/core/fits';
import { fieldsFromPages } from '../src/core/infer';
import { pageMove, repointPages } from '../src/core/pageLinks';
import { findProblems, readSettings } from '../src/core/settings';
import { wordsIn } from '../src/core/translate';
import type { Field } from '../src/core/types';

const links: Field = {
  title: 'Links', name: 'links', type: 'block', fields: [
    { title: 'Text', name: 'title', type: 'string', required: true, translate: true },
    { title: 'Address', name: 'url', type: 'string', format: 'url', translate: true },
    { title: 'Page', name: 'page', type: 'contentRelationship', contentTypeValue: 'slug' },
  ],
};
const kind: Field = { title: 'Kind', name: 'kind', type: 'choice', freeform: true, choices: ['Recipe', 'Story'] };
const settings = {
  'frontMatter.content.pageFolders': [{ title: 'Blog', path: '[[workspace]]/blog', previewPath: 'blog' }],
  'frontMatter.taxonomy.contentTypes': [{ name: 'default', fields: [{ name: 'title', type: 'string' }, links, kind] }],
  'frontMatter.taxonomy.fieldGroups': [{ id: 'card', fields: [{ ...kind, name: 'look' }] }],
};
const text = JSON.stringify(settings, null, 2);
const config = buildConfig('frontmatter.json', { 'frontmatter.json': text });

describe('a web address', () => {
  it('goes to another site or to a page of this one', () => {
    for (const fine of ['https://example.com', 'HTTP://example.com/a?b=c#d', '//cdn.example.com/x', '/about', '/', '#top', '?page=2', '../about.md', 'bread.md', 'mailto:me@example.com', 'tel:+32470', 'http://localhost:4321/x']) {
      expect(addressProblem(fine), fine).toBeNull();
    }
  });
  it('says what is missing, and what was meant', () => {
    expect(addressProblem('www.example.com/a')?.meant).toBe('https://www.example.com/a');
    expect(addressProblem('me@example.com')?.meant).toBe('mailto:me@example.com');
    for (const wrong of ['bakery', 'https://', 'two words', '/two words', 'javascript:alert(1)']) {
      expect(addressProblem(wrong), wrong).toEqual({ text: expect.stringContaining('This should be a web address') });
    }
    expect(misfitOf(links.fields![1], 'example.com', config)?.fix).toEqual({ label: 'Use https://example.com', value: 'https://example.com' });
  });
});

describe('a color', () => {
  it('is a code, a name or a function', () => {
    for (const fine of ['#f80', '#ff8800', '#ff8800cc', 'teal', 'rgb(1 2 3 / 50%)', 'var(--accent)', 'color-mix(in srgb, var(--a) 20%, red)']) {
      expect(colorProblem(fine), fine).toBeNull();
    }
    for (const wrong of ['#ff880', 'dark blue', '12px', 'rgb(1,2']) {
      expect(colorProblem(wrong), wrong).not.toBeNull();
    }
    expect(colorProblem('ff8800')?.meant).toBe('#ff8800');
  });
});

describe('a list of groups', () => {
  const data = { links: [{ title: 'A', url: 'example.com' }, { url: '/x' }] };
  it('is checked in every group', () => {
    expect(fitOf(data, 'blog/a.md', config).misfits).toMatchObject([{ field: 'links', title: 'Links 1 → Address' }]);
    expect(missingRequired([links], data)).toEqual(['Links 2 → Text']);
    expect(missingRequired([links], {})).toEqual([]);
    expect(misfitOf(links, { title: 'A' }, config)?.text).toBe('This should be a list of groups of fields.');
  });
  it('has its words translated, and not its addresses', () => {
    expect(wordsIn(data, [links], config)).toEqual([['links', 0, 'title']]);
  });
  it('starts empty on a new page', () => {
    expect(newFields('T', config.contentTypes[0], 'blog/t.md', config)).toMatchObject({ links: [] });
  });
  it('is found in pages that have one, but blocks are not', () => {
    expect(fieldsFromPages(['---\nfaq:\n  - question: A\n    answer: B\n---'])[0]).toMatchObject({ name: 'faq', type: 'block', fields: [{ name: 'question' }, { name: 'answer' }] });
    expect(fieldsFromPages(['---\nparts:\n  - fieldGroup: quote\n    words: B\n---'])).toEqual([]);
  });
  it('is unfinished without fields', () => {
    const say = (f: object) => findProblems({ 'frontMatter.taxonomy.contentTypes': [{ name: 'a', fields: [f] }] }, [], () => true).map((p) => p.text);
    expect(say({ name: 'links', type: 'block', fields: [] })).toEqual(['“links” in “a” has no fields yet.']);
    expect(say(links)).toEqual([]);
    expect(say({ name: 'links', type: 'block' })).toEqual(['“links” in “a” has no kinds of blocks yet.']);
  });
  it('follows a page with another name, by its address and by its slug', () => {
    const page = '---\ntitle: Old\n---\n';
    const move = pageMove(page, 'blog/old.md', 'blog/new.md', config);
    const { text: next, count } = repointPages('---\ntitle: X\nlinks:\n  - title: A\n    url: /blog/old\n    page: old\n  - url: /blog/older\n---\n', 'blog/x.md', [move], config);
    expect(next).toBe('---\ntitle: X\nlinks:\n  - title: A\n    url: /blog/new\n    page: new\n  - url: /blog/older\n---\n');
    expect(count).toBe(2);
  });
});

describe('a choice of your own', () => {
  const sources: SettingsSource[] = [{ path: 'frontmatter.json', text, raw: readSettings(text)! }];
  it('is fine where that is allowed', () => {
    expect(misfitOf(kind, 'Interview', config)).toBeNull();
    expect(misfitOf({ ...kind, freeform: undefined }, 'Interview', config)).not.toBeNull();
  });
  it('can be added to the list, in a page type or in a block', () => {
    const [change] = addChoice(sources, 'default', kind, 'Interview');
    expect(readSettings(change.text)!['frontMatter.taxonomy.contentTypes']).toMatchObject([{ fields: [{}, {}, { choices: ['Recipe', 'Story', 'Interview'] }] }]);
    const [other] = addChoice(sources, 'default', { ...kind, name: 'look' }, 'Card');
    expect(readSettings(other.text)!['frontMatter.taxonomy.fieldGroups']).toMatchObject([{ fields: [{ choices: ['Recipe', 'Story', 'Card'] }] }]);
    expect(addChoice(sources, 'default', { ...kind, name: 'gone' }, 'X')).toEqual([]);
  });
});
