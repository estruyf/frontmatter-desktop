// Mistakes found while going through every screen once.
import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { formatDate, isTimeZone } from '../src/core/dates';
import { asList } from '../src/core/fields';
import { copyMediaMeta } from '../src/core/media';
import { readSettings, renameType, usesOfType } from '../src/core/settings';
import { snippetFields, tryRender } from '../src/core/snippets';
import type { Snippet } from '../src/core/types';
import { afterSave } from '../src/ui/publish';
import { freshDraft, isDirty } from '../src/ui/site';

describe('renaming a content type', () => {
  it('does not take over the folders of another one on the way', () => {
    // From “page” by way of “post”, which exists, to “posters”.
    let text = JSON.stringify({ 'frontMatter.taxonomy.contentTypes': [{ name: 'page', fields: [] }, { name: 'post', fields: [] }], 'frontMatter.content.pageFolders': [{ path: 'a', contentTypes: ['page'] }, { path: 'b', contentTypes: ['post'] }] });
    const uses = usesOfType(readSettings(text)!, 0);
    for (const name of ['pos', 'post', 'poste', 'posters']) {
      text = renameType(text, 0, name, uses);
    }
    const raw = readSettings(text)! as Record<string, Array<{ name?: string; contentTypes?: string[] }>>;
    expect(raw['frontMatter.taxonomy.contentTypes'].map((t) => t.name)).toEqual(['posters', 'post']);
    expect(raw['frontMatter.content.pageFolders'].map((f) => f.contentTypes)).toEqual([['posters'], ['post']]);
  });
});

describe('values that are not what they should be', () => {
  it('a number is a list of one', () => {
    expect(asList(2026)).toEqual(['2026']);
    expect(asList(0)).toEqual(['0']);
    expect(asList([1, null, 'a'])).toEqual(['1', 'a']);
  });
  it('an unknown time zone is reported, not a crash', () => {
    expect(isTimeZone('Europe/Brussels')).toBe(true);
    expect(isTimeZone('Mars/Base')).toBe(false);
    const config = buildConfig('frontmatter.json', { 'frontmatter.json': '{"frontMatter.global.timezone": "Mars/Base"}' });
    expect(JSON.stringify(config)).toContain('Mars/Base');
  });
  it('a date format that cannot be used still gives a date', () => {
    expect(formatDate(new Date('2026-12-27T10:00:00Z'), undefined, { format: 'yyyy-MM-dd [oops] n', timezone: 'UTC' })).toContain('2026');
  });
  it('a snippet that is not finished gives nothing', () => {
    const snippet = { body: 'Hello [[#name]]' } as unknown as Snippet;
    expect(() => snippetFields(snippet)).not.toThrow();
    expect(tryRender(snippet, {})).toBeNull();
  });
});

describe('metadata of a copied file', () => {
  it('comes along', () => {
    const next = copyMediaMeta(JSON.stringify({ public: { images: { 'a.png': { alt: 'A' } } } }), '', 'public/images/a.png', 'public/images/b.png');
    expect(JSON.parse(next!).public.images['b.png']).toEqual({ alt: 'A' });
    expect(JSON.parse(next!).public.images['a.png']).toEqual({ alt: 'A' });
  });
});

describe('typing while a save runs', () => {
  const text = '---\ntitle: One\nkind: a\n---\nBody\n';
  const start = { ...freshDraft('s1', text), changes: { title: 'Two' }, body: 'Body and' };
  const written = '---\ntitle: Two\nkind: a\n---\nBody and';
  it('is the next change', () => {
    expect(isDirty(afterSave(start, start, 's2', written, null))).toBe(false);
    const next = afterSave(start, { ...start, body: 'Body and more', changes: { title: 'Two', kind: 'b' } }, 's2', written, null);
    expect(next).toMatchObject({ sha: 's2', original: written, body: 'Body and more', changes: { kind: 'b' }, revision: 0 });
    // Put back to what it was before the save.
    expect(afterSave(start, { ...start, changes: {} }, 's2', written, null).changes).toEqual({ title: 'One' });
  });
  it('goes on top of what someone else changed, unless that is the same', () => {
    const theirs = '---\ntitle: Two\nkind: c\n---\nBody and';
    const now = { ...start, body: 'Body and more' };
    expect(afterSave(start, now, 's2', theirs, written)).toMatchObject({ original: theirs, body: 'Body and more', changes: {}, revision: 1 });
    const both = { ...start, changes: { title: 'Two', kind: 'b' } };
    expect(afterSave(start, both, 's2', theirs, written)).toBe(both);
  });
});
