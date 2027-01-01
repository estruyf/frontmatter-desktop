import { describe, expect, it } from 'vitest';
import { buildConfig, folderFor } from '../src/core/config';
import { asTemplate, fieldsFromTemplate, foldersInside, newPath, scriptsInTemplate, typesFor } from '../src/core/create';
import { parseFile } from '../src/core/frontmatter';
import { templatesOf } from '../src/core/site';

const settings = (more = {}) => buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify({
  'frontMatter.taxonomy.dateFormat': 'yyyy-MM-dd',
  'frontMatter.templates.prefix': '',
  'frontMatter.content.pageFolders': [{ title: 'Docs', path: '[[workspace]]/docs' }],
  'frontMatter.content.placeholders': [{ id: 'sign', value: 'By us' }, { id: 'card', script: './card.mjs' }],
  'frontMatter.custom.scripts': [{ id: 'stamp', title: 'Stamp', script: './s.mjs', hidden: true }, { title: 'No id', script: './n.mjs' }, { id: 'pic', title: 'Pic', script: './p.mjs', type: 'mediaFile' }],
  'frontMatter.taxonomy.contentTypes': [
    { name: 'chapter', isSubContent: true, pageBundle: true, fields: [{ name: 'title', type: 'string' }] },
    { name: 'post', fields: [{ name: 'title', type: 'string' }, { name: 'slug', type: 'slug' }, { name: 'date', type: 'datetime', isPublishDate: true }, { name: 'changed', type: 'datetime', isModifiedDate: true }, { name: 'draft', type: 'draft' }] },
  ],
  ...more,
}) });
const config = settings();
const post = config.contentTypes[1];
const today = new Date().toISOString().slice(0, 10);

describe('templates', () => {
  it('gives a new page its own title, address and dates, and keeps the rest', () => {
    const made = fieldsFromTemplate('My tale', { title: 'Old', slug: 'old', date: '2019-01-01', kind: 'story', sign: '{{sign}}', nested: { list: ['{{title}}', 3] }, card: '{{card}}' }, post, 'docs/my-tale.md', config, { card: '/a.svg' });
    expect(made).toEqual({ title: 'My tale', slug: 'tale', date: today, kind: 'story', sign: 'By us', nested: { list: ['My tale', 3] }, card: '/a.svg', fmContentType: 'post' });
  });

  it('fills in the dates that start with the current time', () => {
    const now = { type: 'datetime' as const, default: '{{now}}' };
    const type = { ...post, fields: [...post.fields, { name: 'made', ...now }, { name: 'old', ...now }, { name: 'later', ...now }, { name: 'event', type: 'datetime' as const }, { name: 'tale', ...now, when: { fieldRef: 'kind', operator: 'eq', value: 'tale' } }] };
    expect(fieldsFromTemplate('My tale', { title: 'Old', made: null, old: '2019-01-01', event: '2019-01-01', kind: 'story' }, type, 'docs/my-tale.md', config))
      .toEqual({ title: 'My tale', made: today, old: today, event: '2019-01-01', kind: 'story', later: today, fmContentType: 'post' });
    expect(parseFile(asTemplate({ title: 'A', made: '2019-01-01', event: '2019-01-01' }, '', type, config)).data).toMatchObject({ made: '{{now}}', event: '2019-01-01' });
  });

  it('starts what is left empty as in any new page', () => {
    const type = { ...post, fields: [...post.fields, { name: 'tags', type: 'tags' as const, default: ['a', 'b'] }, { name: 'comments', type: 'boolean' as const, default: true }, { name: 'shown', type: 'boolean' as const, default: true }, { name: 'cover', type: 'image' as const, default: '/{{slug}}.png' }, { name: 'card', type: 'string' as const, default: '{{card}}' }] };
    expect(fieldsFromTemplate('My tale', { title: 'Old', tags: [], shown: false, cover: '' }, type, 'docs/my-tale.md', config))
      .toEqual({ title: 'My tale', tags: ['a', 'b'], shown: false, cover: '/tale.png', comments: true, fmContentType: 'post' });
  });

  it('reads those the extension makes', () => {
    const made = fieldsFromTemplate('My tale', { title: '{{name}}', slug: '/{{kebabCase name}}/', type: 'post', draft: true }, post, 'docs/my-tale.md', config);
    expect(made).toEqual({ title: 'My tale', slug: 'tale', type: 'post', draft: true });
    expect(fieldsFromTemplate('My tale', { title: '{{title}}', slug: '/{{slug}}/' }, post, 'docs/my-tale.md', config)).toMatchObject({ title: 'My tale', slug: '/tale/' });
    expect(scriptsInTemplate({ a: { b: '{{card}}' } }, config).map((p) => p.id)).toEqual(['card']);
  });

  it('is made of a page, and starts as a draft', () => {
    const { data, body } = parseFile(asTemplate({ title: 'A', slug: 'a', date: '2019-01-01', changed: '2019-01-02', draft: false, kind: 'story' }, 'Text.\n', post, config));
    expect(data).toEqual({ title: '{{title}}', slug: '{{slug}}', date: '{{now}}', changed: '{{now}}', draft: true, kind: 'story', fmContentType: 'post' });
    expect(body.trim()).toBe('Text.');
    expect(fieldsFromTemplate('Bread', data, post, 'docs/bread.md', config)).toMatchObject({ title: 'Bread', slug: 'bread', date: today, changed: today, draft: true });
  });

  it('are the pages in their folder, unless the site has them off', () => {
    const files = ['.frontmatter/templates/b.md', '.frontmatter/templates/a.mdx', '.frontmatter/templates/x.png', 'docs/a.md'];
    expect(templatesOf(files, config)).toEqual(['.frontmatter/templates/a.mdx', '.frontmatter/templates/b.md']);
    expect(templatesOf(files, settings({ 'frontMatter.templates.enabled': false }))).toEqual([]);
    expect(templatesOf(files, settings({ 'frontMatter.templates.folder': '[[workspace]]/docs' }))).toEqual(['docs/a.md']);
  });
});

describe('a page inside another one', () => {
  const folder = folderFor('docs/x.md', config)!;
  it('is offered last, and only where that can be', () => {
    expect(typesFor(folder, config).map((t) => t.name)).toEqual(['post']);
    expect(typesFor(folder, config, true).map((t) => t.name)).toEqual(['post', 'chapter']);
  });

  it('goes in a folder that has pages', () => {
    const paths = ['docs/a.md', 'docs/guide/index.md', 'docs/guide/deep/er/x.md', 'other/b/c.md'];
    expect(foldersInside(folder, paths)).toEqual(['docs/guide', 'docs/guide/deep', 'docs/guide/deep/er']);
    expect(newPath('One', { ...folder, path: 'docs/guide' }, config.contentTypes[0], config, paths)).toBe('docs/guide/one/index.md');
  });

  it('knows the scripts that can run after, also hidden ones', () => {
    expect(config.postScripts.map((s) => s.id)).toEqual(['stamp']);
    expect(config.scripts.map((s) => s.title)).toEqual(['No id', 'Pic']);
  });
});
