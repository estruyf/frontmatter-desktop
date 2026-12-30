// Checking a page, finding where an image is used, and changing tags in pages.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { monthAfter, weeksOf } from '../src/core/calendar';
import { buildConfig } from '../src/core/config';
import { setMediaMeta } from '../src/core/media';
import { readability, sentencesOf } from '../src/core/readability';
import { mentions, repoint } from '../src/core/references';
import { editPage, swapTerms } from '../src/core/terms';
import type { Site } from '../src/core/types';
import { checkLink } from '../src/local/links';
import { Project } from '../src/local/project';
import { checkPage, pointersIn } from '../src/ui/check';

const SETTINGS = {
  'frontMatter.content.publicFolder': 'public',
  'frontMatter.website.host': 'https://example.com',
  'frontMatter.content.pageFolders': [{ title: 'Blog', path: '[[workspace]]/content/blog', previewPath: '/blog' }],
  'frontMatter.taxonomy.customTaxonomy': [{ id: 'series', options: ['One', 'Two'] }],
  'frontMatter.taxonomy.contentTypes': [{ name: 'default', fields: [
    { title: 'Title', name: 'title', type: 'string', required: true }, { title: 'Description', name: 'description', type: 'string' },
    { name: 'date', type: 'datetime', isPublishDate: true }, { name: 'draft', type: 'draft' }, { name: 'tags', type: 'tags' }, { name: 'series', type: 'taxonomy', taxonomyId: 'series' },
  ] }],
};
const config = buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify(SETTINGS) });
const page = (path: string, head = 'title: A') => ({ path, sha: '0'.repeat(40), head: `---\n${head}\n---\n` });
const site = { config, pages: [page('content/blog/first.md'), page('content/blog/second.md', 'title: B\nslug: other')], media: [{ path: 'public/img/a b.png', sha: 'x' }], data: [], drafts: [] } as unknown as Site;
const check = (body: string, data = { title: 'A title', description: 'About it' } as Record<string, unknown>) => checkPage(site, 'content/blog/first.md', data, body);
const said = (body: string, level: string) => check(body).findings.filter((f) => f.level === level).map((f) => f.text);

const made: string[] = [];
afterEach(() => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const folder = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-pages-'));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { dir, project: new Project('x', 'x', dir), read: (p: string) => readFileSync(join(dir, p), 'utf8') };
};

describe('checking a page', () => {
  it('finds links to pages that are not there, and leaves the others alone', () => {
    expect(said('[a](/blog/other) [b](/blog/first/#x) [c](https://example.com/blog/other/) [d](./second.md) [e](/) [f](mailto:a@b.c) [g]({{ link }}) [h](/files/a.pdf)', 'bad')).toEqual([]);
    expect(said('[h](/files/a.pdf)', 'info')).toEqual(['This file is not under Media, so check the link yourself: /files/a.pdf']);
    expect(said('[a](/blog/gone)', 'bad')).toEqual(['You have no page at this address: /blog/gone']);
    expect(said('[a](https://example.com/blog/gone)', 'bad')).toHaveLength(1);
    expect(said('[a](./gone.md)', 'bad')).toEqual(['The page this links to is not there: ./gone.md']);
    // The site can make this page by itself.
    expect(said('[a](/about)', 'bad')).toEqual([]);
    expect(said('[a](/about)', 'info')).toHaveLength(1);
    expect(said('`[a](/blog/gone)`\n\n```\n[a](/blog/gone)\n```', 'bad')).toEqual([]);
  });
  it('looks at images, headings and anchors', () => {
    expect(said('![x](/img/a%20b.png)', 'bad')).toEqual([]);
    expect(said('![x](/img/c.png)', 'bad')).toEqual(['This image is not in the site: /img/c.png']);
    expect(said('![](/img/a%20b.png)', 'warn')).toHaveLength(1);
    expect(said('## Two\n\n#### Four\n\n[a](#two) [b](#nope)', 'warn')).toEqual(['“Four” skips a level: from 2 to 4.', 'There is no heading for the link to #nope on this page.']);
    expect(said('# One', 'warn')).toHaveLength(1);
  });
  it('says where in the text it is, and keeps links to other sites apart', () => {
    const body = 'Hello.\n\nSee [this](https://a.example/x) and [this][r] and https://b.example.\n\n[r]: https://c.example/y';
    expect(pointersIn(body).map((p) => p.url)).toEqual(['https://a.example/x', 'https://c.example/y', 'https://b.example']);
    const { external } = check(body);
    expect(body.slice(external[0].at.from, external[0].at.to)).toBe('[this](https://a.example/x)');
  });
  it('misses required fields and long ones, and checks keywords', () => {
    expect(checkPage(site, 'content/blog/first.md', {}, 'x').findings[0]).toMatchObject({ level: 'bad', text: 'Still empty, but required: Title.' });
    const { findings, keywords } = check('Good bread takes time.', { title: 'Bread '.repeat(20), description: 'x', keywords: ['good bread'] });
    expect(findings.map((f) => f.text).join()).toMatch(/“Title” has 120 characters/);
    expect(keywords).toEqual([{ word: 'good bread', missing: ['title', 'description', 'address', 'headings'] }]);
  });
  it('scores reading', () => {
    expect(readability('Too short.')).toBeNull();
    expect(readability('The cat sat on the mat. '.repeat(10))!.score).toBeGreaterThan(90);
    expect(sentencesOf('One. Two!\n\n- three\n- four\n\nVersion 2.0 is out.')).toEqual(['One.', 'Two!', 'three', 'four', 'Version 2.0 is out.']);
  });
  it('asks nothing of addresses on the own network', async () => {
    for (const url of ['http://localhost:1/x', 'http://192.168.1.1/', 'http://127.0.0.1/', 'http://[::1]/', 'http://printer.local/', 'nonsense']) {
      expect(await checkLink(url)).toBe('unsure');
    }
  });
});

describe('where an image is used', () => {
  const at = (text: string, image = 'public/img/a.png') => mentions(text, 'content/blog/first.md', image, config);
  it('finds every way to write it, and nothing that only looks like it', () => {
    for (const text of ['![x](/img/a.png)', 'cover: /img/a.png', 'cover: "img/a.png"', '<img src="../../public/img/a.png">', '{{< fig src="/img/a.png?w=2" >}}', 'https://example.com/img/a.png', '![x](/img/a.png "Title")']) {
      expect(at(text), text).toBe(1);
    }
    for (const text of ['/img/a.png.bak', '/other/img/a.png', 'https://other.com/img/a.png', '/img/aa.png', '/img/a.pngx', 'a.png', 'x-img/a.png']) {
      expect(at(text), text).toBe(0);
    }
    expect(at('![x](/img/a%20b%28.png)', 'public/img/a b(.png')).toBe(1);
  });
  it('writes the new name the same way', () => {
    expect(repoint('![x](/img/a.png) ../../public/img/a.png /img/ab.png', 'content/blog/first.md', 'public/img/a.png', 'public/img/new.png', config)).toEqual({ text: '![x](/img/new.png) ../../public/img/new.png /img/ab.png', count: 2 });
  });
  it('writes another kind of address when an image goes in or out of the public folder', () => {
    const move = (text: string, from: string, to: string) => repoint(text, 'content/blog/first.md', from, to, config).text;
    expect(move('cover: /img/a.png\n![x](https://example.com/img/a.png)', 'public/img/a.png', 'content/blog/pics/a.png')).toBe('cover: ./pics/a.png\n![x](./pics/a.png)');
    expect(move('![x](./pics/a%20b.png) ![y](pics/a%20b.png)', 'content/blog/pics/a b.png', 'public/img/a b.png')).toBe('![x](/img/a%20b.png) ![y](/img/a%20b.png)');
    expect(move('![x](/img/a.png)', 'public/img/a.png', 'public/2026/a.png')).toBe('![x](/2026/a.png)');
  });
  it('moves an image to another folder, but not to one that is not on the site', async () => {
    const { project, read, dir } = folder({
      'frontmatter.json': JSON.stringify(SETTINGS), 'public/img/A b.png': 'a', 'public/2026/x.png': 'x', 'src/x.ts': '',
      'content/blog/first.md': '---\ntitle: A\n---\n\n![x](/img/A%20b.png)\n',
      '.frontmatter/database/mediaDb.json': JSON.stringify({ public: { img: { 'a b.png': { alt: 'A' } } } }),
    });
    await expect(project.renameMedia('public/img/A b.png', '', 'src')).rejects.toThrow(/not be on your site/);
    await expect(project.renameMedia('public/img/A b.png', '', '../out')).rejects.toThrow();
    expect(await project.renameMedia('public/img/A b.png', '', 'public/2026/new')).toEqual({ path: 'public/2026/new/A b.png', changed: ['content/blog/first.md'] });
    expect(read('content/blog/first.md')).toContain('![x](/2026/new/A%20b.png)');
    expect(readFileSync(join(dir, 'public/2026/new/A b.png'), 'utf8')).toBe('a');
    expect(JSON.parse(read('.frontmatter/database/mediaDb.json')).public['2026'].new['a b.png']).toEqual({ alt: 'A' });
  });
  it('gives an image another name, with its details and in the pages', async () => {
    const { project, read, dir } = folder({
      'frontmatter.json': JSON.stringify(SETTINGS), 'public/img/a.png': 'a', 'public/img/b.png': 'b',
      'content/blog/first.md': '---\ntitle: A\ncover: /img/a.png # why\n---\n\n![x](/img/a.png)\n', 'content/blog/second.md': '---\ntitle: B\n---\n\n![x](/img/b.png)\n',
      '.frontmatter/database/mediaDb.json': JSON.stringify({ public: { img: { 'a.png': { alt: 'A', other: 1 } } } }),
    });
    expect(await project.uses(['public/img/a.png', 'public/img/b.png'])).toEqual({ 'public/img/a.png': ['content/blog/first.md'], 'public/img/b.png': ['content/blog/second.md'] });
    await expect(project.renameMedia('public/img/a.png', 'b')).rejects.toThrow(/already is a file/);
    await expect(project.renameMedia('content/blog/first.md', 'x')).rejects.toThrow();
    expect(await project.renameMedia('public/img/a.png', '../New näme')).toEqual({ path: 'public/img/New-name.png', changed: ['content/blog/first.md'] });
    expect(read('content/blog/first.md')).toBe('---\ntitle: A\ncover: /img/New-name.png # why\n---\n\n![x](/img/New-name.png)\n');
    expect(JSON.parse(read('.frontmatter/database/mediaDb.json'))).toEqual({ public: { img: { 'new-name.png': { alt: 'A', other: 1 } } } });
    await project.setMeta('public/img/b.png', { alt: ' B ', title: '' });
    expect(JSON.parse(read('.frontmatter/database/mediaDb.json')).public.img['b.png']).toEqual({ alt: 'B' });
    expect(await project.search('X BLOG')).toMatchObject({ 'content/blog/first.md': expect.stringContaining('![x]') });
    expect(await project.search('nowhere')).toEqual({});
    writeFileSync(join(dir, '.frontmatter/database/mediaDb.json'), 'broken');
    await expect(project.setMeta('public/img/b.png', { alt: 'C' })).rejects.toThrow(/left as it is/);
    expect(read('.frontmatter/database/mediaDb.json')).toBe('broken');
  });
  it('puts an image of another kind in the place of one', async () => {
    const { project, read, dir } = folder({
      'frontmatter.json': JSON.stringify(SETTINGS), 'public/img/a.png': 'a', 'public/img/b.png': 'b', 'public/img/b.webp': 'other',
      'content/blog/first.md': '---\ntitle: A\ncover: /img/a.png\n---\n\n![x](/img/a.png)\n',
      '.frontmatter/database/mediaDb.json': JSON.stringify({ public: { img: { 'a.png': { alt: 'A' } } } }),
    });
    const [a, b] = [(await project.current('public/img/a.png'))!, (await project.current('public/img/b.png'))!];
    const made = (sha: string) => ({ kind: 'webp', sha, bytes: Buffer.from('new') });
    await expect(project.renameMedia('public/img/a.png', '', undefined, made('old'))).rejects.toThrow(/changed on disk/);
    await expect(project.renameMedia('public/img/b.png', '', undefined, made(b))).rejects.toThrow(/already is a file/);
    await expect(project.renameMedia('public/img/a.png', '', undefined, { ...made(a), kind: 'png' })).rejects.toThrow(/of that kind/);
    expect(read('public/img/a.png') + read('public/img/b.png') + read('public/img/b.webp')).toBe('abother');
    expect(await project.renameMedia('public/img/a.png', '', undefined, made(a))).toEqual({ path: 'public/img/a.webp', changed: ['content/blog/first.md'] });
    expect(read('public/img/a.webp')).toBe('new');
    expect(() => readFileSync(join(dir, 'public/img/a.png'))).toThrow();
    expect(read('content/blog/first.md')).toBe('---\ntitle: A\ncover: /img/a.webp\n---\n\n![x](/img/a.webp)\n');
    expect(JSON.parse(read('.frontmatter/database/mediaDb.json')).public.img).toEqual({ 'a.webp': { alt: 'A' } });
  });
  it('sets details without losing what else is known', () => {
    expect(JSON.parse(setMediaMeta('{"public":{"a.png":{"alt":"x","size":3}}}', '', 'public/A.png', { caption: 'C' })!)).toEqual({ public: { 'a.png': { size: 3, caption: 'C' } } });
    expect(JSON.parse(setMediaMeta(undefined, '', 'a.png', { alt: 'A' })!)).toEqual({ 'a.png': { alt: 'A' } });
    // As the extension reads it: with comments, and those stay.
    const noted = setMediaMeta('{\n  // Ours\n  "a.png": { "alt": "x" },\n}\n', '', 'b.png', { alt: 'B' })!;
    expect(noted).toContain('// Ours');
    expect(noted).toContain('"b.png"');
    expect(setMediaMeta('{ oops', '', 'b.png', { alt: 'B' })).toBeNull();
  });
});

describe('tags in pages', () => {
  const edit = (head: string, change: Parameters<typeof editPage>[2]) => editPage(`---\n${head}\n---\nText\n`, 'content/blog/first.md', change, config);
  it('are renamed and merged in place', () => {
    expect(swapTerms(['a', 'b', 'c'], ['b'], 'c')).toEqual(['a', 'c']);
    expect(edit('title: A # x\ntags:\n  - a\n  - b', { swap: { kind: 'tags', from: ['b'], to: 'z' } })).toBe('---\ntitle: A # x\ntags:\n  - a\n  - z\n---\nText\n');
    expect(edit('tags: [a]', { swap: { kind: 'tags', from: ['b'], to: 'z' } })).toBeNull();
    expect(edit('tags: a', { swap: { kind: 'tags', from: ['a'], to: 'z' } })).toContain('tags: z\n');
    expect(edit('series: One', { swap: { kind: 'series', from: ['One'], to: null } })).not.toContain('One');
  });
  it('are added and removed, with the draft status', () => {
    expect(edit('tags: [a]\ndraft: true', { add: [{ kind: 'tags', name: 'b' }], remove: [{ kind: 'tags', name: 'a' }], draft: false })).toMatch(/- b\ndraft: false/);
    expect(edit('title: A', { draft: false })).toBeNull();
    expect(edit('title: A', { draft: true })).toContain('draft: true');
    expect(() => editPage('+++\ntitle = "A"\n+++\n', 'content/blog/first.md', { draft: true }, config)).toThrow(/TOML/);
  });
  it('are changed in the list of the site, wherever that is', async () => {
    const { project, read } = folder({
      'frontmatter.json': `{\n  // Mine\n  "frontMatter.taxonomy.tags": ["a", "b"],\n  "frontMatter.taxonomy.customTaxonomy": [{ "id": "series", "options": ["One", "Two"] }]\n}\n`,
      '.frontmatter/database/taxonomyDb.json': '{\n  "taxonomy": {\n    "tags": ["b", "c"],\n    "categories": ["x"]\n  }\n}',
    });
    await project.saveTerms('tags', ['b'], 'c');
    expect(read('frontmatter.json')).toContain('// Mine\n  "frontMatter.taxonomy.tags": ["a", "c"]');
    expect(JSON.parse(read('.frontmatter/database/taxonomyDb.json'))).toEqual({ taxonomy: { tags: ['c'], categories: ['x'] } });
    await project.saveTerms('tags', [], 'aa');
    expect(JSON.parse(read('.frontmatter/database/taxonomyDb.json')).taxonomy.tags).toEqual(['aa', 'c']);
    await project.saveTerms('series', ['One'], null);
    expect(read('frontmatter.json')).toContain('"options": ["Two"]');
    await project.saveTerms('tags', [], null, ['zz', 'aa', 'mm', 'mm']);
    expect(JSON.parse(read('.frontmatter/database/taxonomyDb.json')).taxonomy.tags).toEqual(['aa', 'c', 'mm', 'zz']);
  });
  it('are added to a list that is new or still empty', async () => {
    const { project, read } = folder({ 'frontmatter.json': '{ "frontMatter.taxonomy.customTaxonomy": [{ "id": "series" }] }\n' });
    await project.saveTerms('series', [], null, ['Two', 'One']);
    expect(JSON.parse(read('frontmatter.json'))['frontMatter.taxonomy.customTaxonomy']).toEqual([{ id: 'series', options: ['One', 'Two'] }]);
    await project.saveTerms('categories', [], null, ['b', 'a']);
    expect(JSON.parse(read('.frontmatter/database/taxonomyDb.json'))).toEqual({ taxonomy: { categories: ['a', 'b'] } });
    await expect(project.saveTerms('nowhere', [], null, ['x'])).rejects.toThrow(/can’t be changed/);
  });
});

describe('a long sentence', () => {
  it('is found in the text, whatever marks are in it', () => {
    const words = 'and then some more of it '.repeat(8).trim();
    const at = (body: string) => checkPage(site, 'content/blog/a.md', { title: 'A', description: 'B' }, body).findings.filter((f) => f.text.startsWith('A sentence')).map((f) => f.at && body.slice(f.at.from, f.at.to));
    expect(at(`Short one.\n\n- First.\n- **Best year**: at least **16,500 km** ${words}.\n`)).toEqual([`**Best year**: at least **16,500 km** ${words}.`]);
    expect(at(`Hi. [Linked](https://a.example/b) ${words} [end](/x)\n\nNext.`)).toEqual([`[Linked](https://a.example/b) ${words} [end](/x)`]);
    // The same start twice: each has its own place.
    expect(at(`The same ${words} one.\n\nThe same ${words} two.`)).toEqual([`The same ${words} one.`, `The same ${words} two.`]);
  });
});

describe('a list in a page', () => {
  it('keeps the quotes of what was there, and writes new names as the site wants', () => {
    const quoted = { ...config, quoteStrings: true };
    const text = "---\ntags:\n  - One\n  - 'Two'\n  - Old\n---\nText\n";
    expect(editPage(text, 'content/blog/a.md', { swap: { kind: 'tags', from: ['Old'], to: 'New' } }, quoted)).toBe("---\ntags:\n  - One\n  - 'Two'\n  - \"New\"\n---\nText\n");
  });
});

describe('the calendar', () => {
  it('has whole weeks, from the day a week starts on', () => {
    expect(weeksOf('2026-12', 1)[0]).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weeksOf('2026-12', 7)[0][0]).toBe('2026-11-29');
    expect(weeksOf('2027-02', 1)).toHaveLength(4);
    expect(weeksOf('2026-12', 1).at(-1)![6]).toBe('2027-01-03');
    expect([monthAfter('2026-12', 1), monthAfter('2026-01', -1)]).toEqual(['2027-01', '2025-12']);
  });
});
