import { describe, expect, it } from 'vitest';
import type { SettingsSource } from '../src/core/dataForm';
import { readSettings } from '../src/core/settings';
import { addTaxonomy, namesOf, problemOfTaxonomy, typesFor } from '../src/core/taxonomyForm';

const source = (path: string, text: string, split = false): SettingsSource => ({ path, text, split, raw: readSettings(text)! });

describe('a kind of the site’s own', () => {
  const types = '{\n  // Mine\n  "frontMatter.taxonomy.contentTypes": [{ "name": "post", "fields": [{ "name": "author", "type": "string" }] }, { "name": "page" }]\n}\n';
  const sources = [source('frontmatter.json', '{}\n'), source('types.json', types), source('.frontmatter/config/taxonomy/contentTypes/talk.json', '{ "name": "talk", "fields": [] }', true)];

  it('goes to the file each part is in', () => {
    const edits = addTaxonomy(sources, 'Series', ['One'], ['post', 'talk']);
    expect(edits.map((e) => e.path)).toEqual(['frontmatter.json', 'types.json', '.frontmatter/config/taxonomy/contentTypes/talk.json']);
    expect(readSettings(edits[0].text)).toEqual({ 'frontMatter.taxonomy.customTaxonomy': [{ id: 'Series', options: ['One'] }] });
    const field = { title: 'Series', name: 'series', type: 'taxonomy', taxonomyId: 'Series' };
    expect(edits[1].text).toContain('// Mine');
    expect(readSettings(edits[1].text)!['frontMatter.taxonomy.contentTypes']).toEqual([{ name: 'post', fields: [{ name: 'author', type: 'string' }, field] }, { name: 'page' }]);
    expect(readSettings(edits[2].text)!.fields).toEqual([field]);
  });
  it('never takes the place of a field that is there', () => {
    expect(typesFor(sources, 'Author')).toEqual([{ name: 'post', taken: true }, { name: 'page', taken: false }, { name: 'talk', taken: false }]);
    expect(addTaxonomy(sources, 'Author', [], ['post']).map((e) => e.path)).toEqual(['frontmatter.json']);
  });
  it('needs a name that is free', () => {
    expect(problemOfTaxonomy(' ', [])).toMatch(/name/);
    expect(problemOfTaxonomy('tags', [])).toMatch(/already/);
    expect(problemOfTaxonomy('Series', ['series'])).toMatch(/already/);
    expect(problemOfTaxonomy('Series', [])).toBeNull();
    expect(namesOf(' a, b\n\nb\nc ,')).toEqual(['a', 'b', 'c']);
  });
});
