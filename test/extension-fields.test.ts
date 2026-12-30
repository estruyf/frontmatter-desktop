import { describe, expect, it } from 'vitest';
import { buildConfig, expandFields } from '../src/core/config';
import { newFields, newItem } from '../src/core/create';
import { emptyValue } from '../src/core/data';
import { decodeEmoji, encodeEmoji } from '../src/core/emoji';
import { contentTypeFor, missingRequired } from '../src/core/fields';
import { misfitOf } from '../src/core/fits';
import { entryKey, keptOf, recordsOf, typeOfRecord } from '../src/core/records';
import { alsoChanges } from '../src/core/whenShown';
import type { Field } from '../src/core/types';

const make = (settings: object) => buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify(settings) });

describe('emoji as codes', () => {
  it('writes them like the extension, and reads them back', () => {
    expect(encodeEmoji('Bread 🍞!')).toBe('Bread \\u1F35E!');
    for (const text of ['Bread 🍞!', '🍞🥖', '❤️ed', '© 2026', '👩‍🍳ab', 'Plain 1#', '']) {
      expect(decodeEmoji(encodeEmoji(text)), text).toBe(text);
    }
    expect(decodeEmoji('C:\\users\\u0041')).toBe('C:\\users\\u0041');
  });
  it('does so for the title of a new page', () => {
    const config = make({});
    const type = { name: 'default', fields: [{ name: 'title', type: 'string', encodeEmoji: true }] as Field[] };
    expect(newFields('Bread 🍞', type, 'a.md', config).title).toBe('Bread \\u1F35E');
  });
});

describe('fields that come from a group', () => {
  const config = make({
    'frontMatter.taxonomy.fieldGroups': [
      { id: 'seo', fields: [{ name: 'lead', title: 'Lead', type: 'string', required: true, default: 'Hi {{title}}' }] },
      { id: 'more', fields: [{ name: 'x', type: 'string' }, { name: 'c', type: 'fieldCollection', fieldGroup: 'seo' }] },
      { id: 'loop', fields: [{ name: 'again', type: 'fields', fieldGroup: 'loop' }] },
    ],
    'frontMatter.taxonomy.contentTypes': [{ name: 'default', fields: [
      { name: 'a', title: 'A', type: 'fields', fields: [{ name: 'c', type: 'fieldCollection', fieldGroup: 'more' }] },
      { name: 'b', title: 'B', type: 'fields', fieldGroup: ['seo'] },
      { name: 'list', title: 'List', type: 'block', fields: [{ name: 'c', type: 'fieldCollection', fieldGroup: 'seo' }] },
      { name: 'loop', type: 'fieldCollection', fieldGroup: 'loop' },
    ] }],
  });
  it('are found at every depth, and a group in itself ends', () => {
    const { fields } = contentTypeFor({}, 'a.md', config);
    expect(fields.slice(0, 3).map((f) => f.fields!.map((x) => x.name))).toEqual([['x', 'lead'], ['lead'], ['lead']]);
    expect(expandFields(config.contentTypes[0].fields, config)).toBe(expandFields(config.contentTypes[0].fields, config));
  });
  it('are checked and filled in as well', () => {
    const type = contentTypeFor({}, 'a.md', config);
    expect(missingRequired(type.fields, { list: [{}] })).toEqual(['Lead', 'Lead', 'List 1 → Lead']);
    expect(newFields('Bread', type, 'a.md', config)).toMatchObject({ a: { x: '', lead: 'Hi Bread' }, b: { lead: 'Hi Bread' } });
  });
});

describe('a default', () => {
  it('can have another field of the page, or a date', () => {
    const fields: Field[] = [{ name: 'kind', type: 'string', default: 'bread' }, { name: 'path', type: 'string', default: '{{fm.kind}}/{{date|yyyy}}' }, { name: 'none', type: 'string', default: '{{fm.gone}}' }];
    expect(newFields('A', { name: 'default', fields }, 'a.md', make({}))).toMatchObject({ path: `bread/${new Date().getFullYear()}`, none: '{{fm.gone}}' });
  });
});

describe('a new block', () => {
  it('starts with what its fields have a default for, and nothing else', () => {
    const fields: Field[] = [
      { name: 'title', type: 'string' }, { name: 'draft', type: 'draft' }, { name: 'size', type: 'choice', choices: ['s', 'm'], default: 'm' }, { name: 'wide', type: 'boolean', default: false },
      { name: 'more', type: 'fields', fields: [{ name: 'n', type: 'number', default: 2 }, { name: 'm', type: 'number' }] }, { name: 'none', type: 'fields', fields: [{ name: 'm', type: 'number' }] },
    ];
    expect(newItem(fields, 'Page', 'a.md', make({}))).toEqual({ size: 'm', wide: false, more: { n: 2 } });
  });
});

describe('a field that is no longer shown', () => {
  const fields: Field[] = [
    { name: 'on', type: 'boolean' },
    { name: 'link', type: 'string', when: { fieldRef: 'on', operator: 'eq', value: true } },
    { name: 'label', type: 'string', when: { fieldRef: 'link', operator: 'neq', value: undefined } },
    { name: 'off', type: 'string', when: { fieldRef: 'on', operator: 'eq', value: false } },
  ];
  it('is emptied, with what hangs on it, and comes back', () => {
    const kept = new Map<string, unknown>();
    expect(alsoChanges(fields, { on: true, link: '/a', label: 'A' }, 'on', false, kept)).toEqual({ link: undefined, label: undefined });
    expect(alsoChanges(fields, { on: false }, 'on', true, kept)).toEqual({ link: '/a', label: 'A' });
  });
  it('is left alone when it was not shown before', () => {
    expect(alsoChanges(fields, { on: true, off: 'old' }, 'link', 'x', new Map())).toEqual({});
  });
});

describe('records with the form of a data type', () => {
  const schema = { type: 'object', properties: { name: { type: 'string' }, stars: { type: 'number', default: 5 } } };
  const config = make({ 'frontMatter.data.types': [{ id: 'review', schema }, { id: 'quote', schema }, { id: 'broken' }] });
  const one: Field = { name: 'r', type: 'json', dataType: 'review' };
  it('are a list, or else JSON', () => {
    expect(recordsOf(one, undefined, config)).toEqual([]);
    expect(recordsOf(one, [{ name: 'a' }], config)).toHaveLength(1);
    for (const value of [{ name: 'a' }, ['a'], 'a']) {
      expect(recordsOf(one, value, config)).toBeNull();
    }
    expect(recordsOf({ ...one, dataType: undefined }, [], config)).toBeNull();
    expect(recordsOf({ ...one, dataType: 'gone' }, [], config)).toBeNull();
  });
  it('know their form', () => {
    const two: Field = { ...one, dataType: ['review', 'quote'] };
    expect(typeOfRecord({}, one, config)?.id).toBe('review');
    expect(typeOfRecord({}, two, config)).toBeUndefined();
    expect(typeOfRecord({ dataType: 'quote' }, two, config)?.id).toBe('quote');
    expect(emptyValue(schema)).toEqual({ stars: 5 });
  });
});

describe('an entry of a data file with more than its key', () => {
  const field: Field = { name: 'p', type: 'dataFile', dataFileId: 'd', dataFileKey: 'id', dataFileAdditionalFields: ['name', 'gone'] };
  it('is a group in the page', () => {
    expect(keptOf(field, { id: 3, name: 'Ann', role: 'x' })).toEqual({ id: 3, name: 'Ann' });
    expect(entryKey(field, { id: 3, name: 'Ann' })).toBe('3');
    expect(entryKey(field, 'ann')).toBe('ann');
    expect(misfitOf(field, [{ id: 3 }, 'ann'], make({}))).toBeNull();
    expect(misfitOf(field, { other: 1 }, make({}))?.text).toBe('This should be an entry of the data file.');
  });
});
