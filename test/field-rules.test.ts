import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { breaksRule, PRESETS, regexOf, ruleProblem, withRule } from '../src/core/fieldRules';
import { copyOf, FIELD_SETS, newInSet } from '../src/core/fieldSets';
import { fitOf, misfitOf } from '../src/core/fits';
import type { Field } from '../src/core/types';

const configOf = (raw: object) => buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify(Object.fromEntries(Object.entries(raw).map(([k, v]) => [`frontMatter.${k}`, v]))) });
const field = (more: Partial<Field>): Field => ({ name: 'code', type: 'string', ...more });

describe('rules for a text', () => {
  it('checks the whole text, with the words of the site', () => {
    const rule = { pattern: '[A-Z]{2}-\\d+', message: 'Such as AB-12.' };
    expect(breaksRule(rule, 'AB-12')).toBeNull();
    expect(breaksRule(rule, 'AB-12 and more')).toBe('Such as AB-12.');
    expect(breaksRule({ pattern: 'a|b' }, 'ab')).toMatch(/not written the way/);
    expect(breaksRule(rule, '')).toBeNull();
  });
  it('counts characters as people do', () => {
    expect(breaksRule({ maxLength: 2 }, '👋👋')).toBeNull();
    expect(breaksRule({ minLength: 5 }, 'four')).toBe('This should have 5 characters or more, and has 4.');
  });
  it('has examples that fit their own rule', () => {
    for (const p of PRESETS) {
      expect(breaksRule(p, p.example), p.id).toBeNull();
      expect(breaksRule(p, 'No, not this!'), p.id).toBe(p.message);
    }
  });
  it('leaves a pattern that is wrong alone, and says so', () => {
    expect(regexOf('([a-z')).toBeNull();
    expect(breaksRule({ pattern: '([a-z' }, 'x')).toBeNull();
    expect(ruleProblem(field({ validation: { pattern: '([a-z' } }))).toMatch(/can’t be read/);
    expect(regexOf('[a\\-z]+')!.test('a-z')).toBe(true);
  });
  it('is gone when only the message is left', () => {
    expect(withRule(field({ validation: { pattern: 'x', message: 'No' } }), { pattern: undefined })).toBeUndefined();
    expect(withRule(field({}), { maxLength: 10 })).toEqual({ maxLength: 10 });
  });
});

describe('on a page', () => {
  const rule = { pattern: '\\d+', message: 'Only numbers.' };
  it('is told at the field, in a list and inside groups and blocks', () => {
    const config = configOf({
      'taxonomy.contentTypes': [{ name: 'default', fields: [{ name: 'code', type: 'string', validation: rule }, { name: 'codes', type: 'list', validation: rule }, { name: 'g', type: 'fields', fields: [{ name: 'in', type: 'string', validation: rule }] }, { name: 'steps', type: 'block', fieldGroup: ['step'] }] }],
      'taxonomy.fieldGroups': [{ id: 'step', fields: [{ name: 'code', title: 'Code', type: 'string', validation: rule }] }],
    });
    const { misfits } = fitOf({ code: 'x', codes: ['1', 'two'], g: { in: 'y' }, steps: [{ fieldGroup: 'step', code: '1' }, { fieldGroup: 'step', code: 'z' }] }, 'a.md', config);
    expect(misfits.map((m) => `${m.field} | ${m.title} | ${m.text}`)).toEqual(['code | code | Only numbers.', 'codes | codes | “two”: Only numbers.', 'g | g → in | Only numbers.', 'steps | steps 2 → Code | Only numbers.']);
  });
  it('is quiet when the site turns checking off, as in the extension', () => {
    expect(misfitOf(field({ validation: rule }), 'x', configOf({ 'validation.enabled': false }))).toBeNull();
    expect(misfitOf(field({ validation: rule }), 'x', configOf({}))).not.toBeNull();
  });
});

describe('sets of fields', () => {
  it('adds only what is not there', () => {
    const publishing = FIELD_SETS.find((s) => s.id === 'publishing')!;
    expect(newInSet(publishing, [{ name: 'published', type: 'datetime', isPublishDate: true }, { name: 'concept', type: 'draft' }]).map((f) => f.name)).toEqual(['lastmod']);
    const cover = FIELD_SETS.find((s) => s.id === 'cover')!;
    expect(newInSet(cover, [{ name: 'hero', type: 'image', isPreviewImage: true }])[0]).toMatchObject({ name: 'cover', isPreviewImage: undefined });
  });
  it('gives a copy a name that is free', () => {
    const f: Field = { name: 'date', title: 'Date', type: 'datetime', isPublishDate: true };
    expect(copyOf(f, [f, { name: 'date2', type: 'string' }])).toEqual({ name: 'date3', title: 'Date 3', type: 'datetime' });
    expect(copyOf(f, [])).toBe(f);
  });
});
