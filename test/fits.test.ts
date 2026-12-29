import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import type { SettingsSource } from '../src/core/dataForm';
import { fitOf, misfitOf, usualValues } from '../src/core/fits';
import { readSettings } from '../src/core/settings';
import { addToType } from '../src/core/typeFields';
import type { Field } from '../src/core/types';

const settings = {
  'frontMatter.taxonomy.dateFormat': 'yyyy-MM-dd',
  'frontMatter.taxonomy.tags': ['Bread', 'Rye'],
  'frontMatter.panel.freeform': false,
  'frontMatter.taxonomy.contentTypes': [
    { name: 'default', fields: [{ name: 'title', type: 'string' }] },
    {
      name: 'post',
      fields: [
        { title: 'Title', name: 'title', type: 'string', required: true },
        { title: 'Date', name: 'date', type: 'datetime', default: '{{now}}' },
        { title: 'Draft', name: 'draft', type: 'draft', default: true },
        { title: 'Layout', name: 'layout', type: 'string', default: 'wide' },
        { title: 'Kind', name: 'kind', type: 'choice', choices: ['Recipe', { id: 'story', title: 'Story' }] },
        { title: 'SEO', name: 'seo', type: 'fields', fields: [{ title: 'Hide', name: 'noindex', type: 'boolean' }] },
        { title: 'Time', name: 'time', type: 'number', when: { fieldRef: 'kind', operator: 'eq', value: 'Recipe' } },
      ],
    },
  ],
};
const config = buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify(settings) });
const field = (type: Field['type'], more: Partial<Field> = {}): Field => ({ name: 'x', type, ...more });
const fix = (f: Field, value: unknown) => misfitOf(f, value, config)?.fix?.value;

describe('what is filled in, next to what the field asks for', () => {
  it('leaves everything alone that is fine or empty', () => {
    for (const [f, v] of [
      [field('string'), 'a'], [field('string'), 12], [field('number'), 0], [field('boolean'), 'true'], [field('datetime'), '2026-12-24'], [field('datetime'), '2026-12-24T10:00:00.000Z'],
      [field('tags'), 'Bread, Rye'], [field('list'), ['a', 1]], [field('image', { multiple: true }), ['a.png']], [field('choice', { choices: ['1', '2'] }), 1], [field('number'), 1.5],
      [field('number'), ''], [field('fields'), null], [field('json'), 'x'], [field('choice'), 'anything'],
    ] as Array<[Field, unknown]>) {
      expect(misfitOf(f, v, config), `${f.type} ${JSON.stringify(v)}`).toBeNull();
    }
  });

  it('gives the value it was most likely meant to be', () => {
    expect(fix(field('number'), ' 50 ')).toBe(50);
    expect(fix(field('number', { numberOptions: { max: 10 } }), 12)).toBe(10);
    expect(fix(field('boolean'), 'yes')).toBe(true);
    expect(fix(field('choice', { choices: ['Recipe'] }), 'recipe')).toBe('Recipe');
    expect(fix(field('choice', { choices: ['Recipe'], multiple: true }), ['recipe'])).toEqual(['Recipe']);
    expect(fix(field('choice', { choices: ['Recipe'] }), ['Recipe'])).toBe('Recipe');
    expect(fix(field('string'), ['one'])).toBe('one');
    expect(fix(field('tags'), ['bread', 'Rye'])).toEqual(['Bread', 'Rye']);
  });

  it('gives none when it can not know', () => {
    for (const [f, v] of [
      [field('number'), 'many'], [field('string'), ['a', 'b']], [field('datetime'), 'soon'], [field('choice', { choices: ['a', 'b'] }), ['a', 'b']],
      [field('tags'), ['Cheese']], [field('fields'), 'x'], [field('block'), { a: 1 }], [field('list'), [{ a: 1 }]], [field('boolean'), 'perhaps'],
      [field('tags', { taxonomyLimit: 1 }), ['Bread', 'Rye']],
    ] as Array<[Field, unknown]>) {
      const found = misfitOf(f, v, config);
      expect(found?.text, `${f.type} ${JSON.stringify(v)}`).toBeTruthy();
      expect(found?.fix).toBeUndefined();
    }
  });
});

describe('a page and its page type', () => {
  it('finds what is absent, extra, and wrong inside a group', () => {
    const fit = fitOf({ fmContentType: 'post', title: 'A', seo: { noindex: 'perhaps' }, author: 'Ann' }, 'a.md', config);
    expect(fit.absent.map((f) => f.name)).toEqual(['date', 'draft', 'layout', 'kind']);
    expect(fit.extra).toEqual(['author']);
    expect(fit.misfits).toMatchObject([{ field: 'seo', title: 'SEO → Hide' }]);
    expect(fit.unknown).toBeUndefined();
  });

  it('fills in what a new page has, but not a date or whether it is a draft', () => {
    const data = { fmContentType: 'post', title: 'A' };
    expect(usualValues(fitOf(data, 'a.md', config), 'A', data, 'a.md', config)).toEqual({ layout: 'wide' });
  });

  it('says when the page type is not there', () => {
    expect(fitOf({ fmContentType: 'gone', title: 'A' }, 'a.md', config)).toMatchObject({ unknown: 'gone', type: { name: 'default' } });
  });
});

describe('more fields for a page type', () => {
  const source = (path: string, text: string, split = false): SettingsSource => ({ path, text, split, raw: readSettings(text)! });
  const weight: Field = { title: 'Weight', name: 'weight', type: 'number' };

  it('goes in the file it is in, and keeps the comments', () => {
    const text = '{\n  // ours\n  "frontMatter.taxonomy.contentTypes": [\n    { "name": "post", "fields": [{ "name": "title", "type": "string" }] }\n  ]\n}\n';
    const [out] = addToType([source('frontmatter.json', text)], 'post', [weight, { name: 'title', type: 'number' }]);
    expect(out.text).toContain('// ours');
    expect((readSettings(out.text)!['frontMatter.taxonomy.contentTypes'] as Array<{ fields: Field[] }>)[0].fields).toEqual([{ name: 'title', type: 'string' }, weight]);
    const split = source('.frontmatter/config/taxonomy/contentTypes/post.json', '{ "name": "post", "fields": [] }', true);
    expect(addToType([source('frontmatter.json', '{}'), split], 'post', [weight]).map((f) => f.path)).toEqual([split.path]);
  });

  it('writes the standard page type down when the site has none', () => {
    const [out] = addToType([source('frontmatter.json', '{}\n')], 'default', [weight]);
    const types = readSettings(out.text)!['frontMatter.taxonomy.contentTypes'] as Array<{ name: string; fields: Field[] }>;
    expect(types[0].name).toBe('default');
    expect(types[0].fields.map((f) => f.name)).toContain('title');
    expect(types[0].fields.at(-1)).toEqual(weight);
  });
});
