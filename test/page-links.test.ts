import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { linksTo, pageMove, rebase, repointPages } from '../src/core/pageLinks';

const config = buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify({
  'frontMatter.content.pageFolders': [{ title: 'Blog', path: '[[workspace]]/content/blog' }],
  'frontMatter.preview.pathName': 'blog', 'frontMatter.website.host': 'https://example.com', 'frontMatter.preview.trailingSlash': true,
  'frontMatter.taxonomy.contentTypes': [{ name: 'default', fields: [{ name: 'title', type: 'string' }, { name: 'next', type: 'contentRelationship', contentTypeValue: 'slug' }, { name: 'more', type: 'contentRelationship', multiple: true }] }],
}) });
const move = pageMove('---\ntitle: Rye\n---\n', 'content/blog/rye.md', 'content/blog/rye-bread.md', config);
const at = (text: string, file = 'content/blog/other.md') => repointPages(text, file, [move], config);

describe('links to a page that gets another name', () => {
  it('follow by address, with what comes behind it', () => {
    expect(at('[a](/blog/rye/) [b](/blog/rye) [c](/blog/rye/#oven "T") [d](https://example.com/blog/rye?x=1) <a href="/blog/rye">').text)
      .toBe('[a](/blog/rye-bread/) [b](/blog/rye-bread) [c](/blog/rye-bread/#oven "T") [d](https://example.com/blog/rye-bread?x=1) <a href="/blog/rye-bread">');
  });
  it('follow by file, from the folder of the page', () => {
    expect(at('[a](rye.md) [b](./rye.md#x) {{< ref "rye.md" >}}').text).toBe('[a](rye-bread.md) [b](./rye-bread.md#x) {{< ref "rye-bread.md" >}}');
    expect(at('[a](../blog/rye.md)', 'content/docs/x.md').text).toBe('[a](../blog/rye-bread.md)');
    expect(at('---\nmore:\n  - /content/blog/rye.md\n---\n').text).toBe('---\nmore:\n  - /content/blog/rye-bread.md\n---\n');
  });
  it('follow in a field that keeps the slug, and only there', () => {
    expect(at('---\ntitle: rye\nnext: rye\n---\n\nrye\n')).toEqual({ text: '---\ntitle: rye\nnext: rye-bread\n---\n\nrye\n', count: 1 });
  });
  it('leave everything else alone', () => {
    const text = 'See /blog/rye here. [a](/blog/rye/rolls) [b](/blog/ryes) [c](/en/blog/rye) [d](https://other.com/blog/rye) [e](my-rye.md) [f](/blog/rye.html)';
    expect(at(text)).toEqual({ text, count: 0 });
  });
  it('are counted without changing anything', () => {
    expect(linksTo('---\nnext: rye\n---\n[a](/blog/rye/)', 'content/blog/other.md', pageMove('', move.from, move.from, config), config)).toBe(2);
  });
});

it('keeps what a page points at from its own folder right when it moves', () => {
  const there = new Set(['content/blog/other.md', 'content/images/a b.png', 'content/blog/rye/own.png']);
  const has = (p: string) => there.has(p);
  expect(rebase('![x](../images/a%20b.png) [o](./other.md#h) [p](other.md) [q](./gone.md)\n---\nimg: ../images/x.png', 'content/blog/rye.md', 'content/blog/old/rye.md', '', has))
    .toEqual({ text: '![x](../../images/a%20b.png) [o](../other.md#h) [p](../other.md) [q](./gone.md)\n---\nimg: ../images/x.png', count: 3 });
  expect(rebase('![x](./own.png)', 'content/blog/rye/index.md', 'content/rye/index.md', 'content/blog/rye', has).count).toBe(0);
});
