import { describe, expect, it } from 'vitest';
import { describeChanges } from '../src/core/describe';
import { nameOfSetting, onlyInVSCode } from '../src/core/settingNames';
import schema from '../src/core/settings-schema.json';

const T = 'frontMatter.taxonomy.contentTypes';
const type = (name: string, ...fields: object[]) => ({ name, fields });
const f = (name: string, more: object = {}) => ({ name, type: 'string', ...more });

describe('changes in words', () => {
  it('tells what happened to page types and fields', () => {
    expect(describeChanges({ [T]: [type('post', f('title'), f('old'))] }, { [T]: [type('post', f('title', { required: true }), f('old'), f('cover'), f('kind')), type('recipe')] }))
      .toEqual(['New page type “recipe”.', 'New fields: “cover” and “kind” in “post”.', 'Changed for the field “title” in “post”: required.']);
    expect(describeChanges({ [T]: [type('post', f('a'), f('b'))] }, { [T]: [type('post', f('b'), f('a'))] })).toEqual(['Another order of the fields in “post”.']);
    expect(describeChanges({ [T]: [type('post', f('a'))] }, { [T]: [type('article', f('a'))] })).toEqual(['The page type “post” is called “article” now.']);
    expect(describeChanges({ [T]: [type('post', f('a')), type('b')] }, { [T]: [type('post')] })).toEqual(['Removed page type “b”.', 'Removed field “a” in “post”.']);
  });
  it('goes into groups of fields', () => {
    const group = (...fields: object[]) => type('post', { name: 'seo', title: 'SEO', type: 'fields', fields });
    expect(describeChanges({ [T]: [group()] }, { [T]: [group(f('x'))] })).toEqual(['New field “x” in “post” → SEO.']);
  });
  it('says what a setting is now', () => {
    expect(describeChanges({ 'frontMatter.website.host': 'https://a.com' }, { 'frontMatter.website.host': 'https://b.com', 'frontMatter.content.autoUpdateDate': true }))
      .toEqual(['“Address of the site” goes from “https://a.com” to “https://b.com”.', '“Fill in the date of the last change when saving” is on.']);
    expect(describeChanges({ 'frontMatter.taxonomy.tags': ['a', 'b'] }, { 'frontMatter.taxonomy.tags': ['a', 'c'] })).toEqual(['“Tags”: added “c”, removed “b”.']);
    expect(describeChanges({ 'frontMatter.website.host': 'x' }, {})).toEqual(['“Address of the site” is not set any more.']);
    expect(describeChanges({ a: 1 }, { a: 1 })).toEqual([]);
  });
});

it('has a name for every setting', () => {
  for (const { key } of schema.settings) {
    expect(nameOfSetting(key), key).toMatch(/^[A-Z]/);
  }
  const names = schema.settings.map((s) => nameOfSetting(s.key));
  expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  expect(onlyInVSCode('frontMatter.preview.host')).toBe(true);
  expect(onlyInVSCode('frontMatter.website.host')).toBe(false);
});
