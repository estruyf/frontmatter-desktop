import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { findIn, replaceInPage } from '../src/core/findText';

const config = buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify({
  'frontMatter.content.pageFolders': [{ title: 'Blog', path: '[[workspace]]/blog' }],
  'frontMatter.taxonomy.contentTypes': [{
    name: 'default', pageBundle: false, fields: [
      { name: 'title', type: 'string' }, { name: 'slug', type: 'slug' }, { name: 'link', type: 'string' }, { name: 'tags', type: 'tags' }, { name: 'mood', type: 'choice', choices: ['bread'] },
      { name: 'seo', type: 'fields', fields: [{ name: 'title', title: 'For search', type: 'string' }] },
      { name: 'questions', type: 'block', fields: [{ name: 'q', type: 'string' }] },
    ],
  }],
}) });
const page = `---
# About bread
title: Bread for all
slug: bread-for-all
link: /blog/bread
tags: [bread]
mood: bread
seo:
  title: "Best bread: a list"
questions:
  - q: Why bread?
---
Bread and [my bread](/blog/bread "x") at https://bread.example/bread.

![bread](bread.png) <img src="/bread.png"> Crispbread.
`;
const change = (to: string | null, more = {}, addresses = false) => replaceInPage(page, 'blog/bread.md', { find: 'bread', ...more }, to, config, addresses);

describe('find', () => {
  it('finds a text as it is, with capitals and whole words when asked', () => {
    expect(findIn('a.b A.B axb', { find: 'a.b' })).toEqual([{ from: 0, to: 3 }, { from: 4, to: 7 }]);
    expect(findIn('a.b A.B', { find: 'a.b', exact: true })).toHaveLength(1);
    expect(findIn('één eénheid één', { find: 'één', word: true })).toEqual([{ from: 0, to: 3 }, { from: 12, to: 15 }]);
    expect(findIn('a/b $1 a/b', { find: 'a/b' })).toHaveLength(2);
    expect(findIn('aaaa', { find: 'a' }, 2)).toHaveLength(2);
    expect(findIn('text', { find: '' })).toEqual([]);
  });
});

describe('replace in a page', () => {
  it('changes the text and the fields for a text, and leaves addresses, tags, slugs and choices', () => {
    const { text, hits } = change('$& cake');
    expect(text).toContain('# About bread\ntitle: $& cake for all\n');
    expect(text).toContain('slug: bread-for-all\nlink: /blog/bread\ntags: [bread]\nmood: bread\n');
    expect(text).toContain('title: "Best $& cake: a list"');
    expect(text).toContain('q: Why $& cake?');
    expect(text).toContain('$& cake and [my $& cake](/blog/bread "x") at https://bread.example/bread.\n\n![$& cake](bread.png) <img src="/bread.png"> Crisp$& cake.');
    expect(hits.map((h) => h.where)).toEqual(['title', 'For search', 'q', '', '', '', '']);
    expect(hits[1]).toEqual({ where: 'For search', before: 'Best ', found: 'bread', after: ': a list' });
  });
  it('takes addresses along when asked', () => {
    const { text } = change('cake', {}, true);
    expect(text).toContain('link: /blog/cake');
    expect(text).toContain('(/blog/cake "x") at https://cake.example/cake.');
    expect(text).toContain('slug: bread-for-all');
  });
  it('only looks without something to put there, and gives the same text when there is nothing', () => {
    expect(change(null).text).toBe(page);
    expect(change('x', { find: 'rye' })).toEqual({ hits: [], text: page });
    expect(change('x', { word: true }).text).toContain('Crispbread');
  });
  it('keeps the front matter it can not write, and changes the text', () => {
    const toml = '+++\ntitle = "Bread"\n+++\nBread\n';
    expect(replaceInPage(toml, 'blog/a.md', { find: 'bread' }, 'Cake', config).text).toBe('+++\ntitle = "Bread"\n+++\nCake\n');
  });
});
