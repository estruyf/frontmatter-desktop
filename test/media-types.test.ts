import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { mediaFields, mediaMeta, setMediaMeta } from '../src/core/media';
import { findProblems } from '../src/core/settings';

const of = (types?: unknown) => buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify(types ? { 'frontMatter.media.contentTypes': types } : {}) });
const names = (path: string, types?: unknown) => mediaFields(path, of(types)).map((f) => f.name);

describe('own details for images and videos', () => {
  it('has the usual ones without the setting, and no description for a video', () => {
    expect(names('a.PNG')).toEqual(['alt', 'caption', 'title']);
    expect(names('a.mp4')).toEqual(['caption', 'title']);
    expect(names('a.pdf')).toEqual(['caption', 'title']);
  });

  it('goes by the ending, as the extension does, and then by the one for everything', () => {
    const types = [{ name: 'photo', fileTypes: ['.JPG', 'png'], fields: [{ title: 'By', name: 'by', type: 'string', single: true }, { title: 'No name' }] }];
    expect(mediaFields('x/a.jpg', of(types))).toEqual([{ name: 'by', title: 'By', single: true }]);
    expect(names('a.gif', types)).toEqual(['alt', 'caption', 'title']);
    expect(names('a.gif', [...types, { name: 'default', fileTypes: null, fields: [{ name: 'all' }] }])).toEqual(['all']);
    expect(names('a.jpg', 'nonsense')).toEqual(['alt', 'caption', 'title']);
  });

  it('keeps them in the database of the extension, and leaves the rest of it', () => {
    const text = '{"public":{"a.png":{"alt":"x","by":"Ann","size":3}}}';
    expect(mediaMeta(text, '')('public/a.png')).toEqual({ alt: 'x', by: 'Ann' });
    expect(JSON.parse(setMediaMeta(text, '', 'public/a.png', { alt: 'x', by: ' Bob ', licence: 'CC' })!).public['a.png']).toEqual({ alt: 'x', by: 'Bob', licence: 'CC', size: 3 });
    expect(JSON.parse(setMediaMeta(text, '', 'public/a.png', { alt: 'x', by: '' })!).public['a.png']).toEqual({ alt: 'x', size: 3 });
    expect(setMediaMeta(text, '', 'public/a.png', JSON.parse('{"__proto__":"x"}'))).toBeNull();
  });

  it('asks for a name', () => {
    const texts = (fields: unknown[]) => findProblems({ 'frontMatter.media.contentTypes': [{ name: 'Images', fields }] }, [], () => true).map((p) => p.text);
    expect(texts([{ title: '', name: '' }])).toEqual(['“Images” has a detail without a name.']);
    expect(texts([{ name: 'by' }, { name: 'by' }])).toEqual(['“Images” has two details named “by”.']);
  });
});
