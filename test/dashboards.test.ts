import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { createSlug, newFields, newFile, newPath, previewPath, slugify, typesFor } from '../src/core/create';
import { readData, writeData } from '../src/core/data';
import { parseFile } from '../src/core/frontmatter';
import { readOutput, scriptsFor } from '../src/core/scripts';
import { draftBranch, draftMessage, readDraftMessage } from '../src/core/drafts';
import { mediaMeta } from '../src/core/media';
import { mediaSnippetFor, renderSnippet, snippetDefaults, snippetFields } from '../src/core/snippets';
import type { DataFile, Snippet } from '../src/core/types';
import { freshDraft, isDirty, withText } from '../src/ui/site';

const make = (settings: object, extra: Record<string, string> = {}) =>
  buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify(Object.fromEntries(Object.entries(settings).map(([k, v]) => [`frontMatter.${k}`, v]))), ...extra });
const folders = { 'templates.prefix': '', 'content.pageFolders': [{ title: 'Blog', path: '[[workspace]]/blog' }] };

describe('new pages', () => {
  it('names files as the extension does', () => {
    const config = make(folders);
    const [folder] = config.folders;
    const [type] = typesFor(folder, config);
    expect(newPath('Crème brûlée, twice!', folder, type, config, [])).toBe('blog/creme-brulee-twice.md');
    expect(newPath('A page', folder, { ...type, pageBundle: true, fileType: 'mdx' }, config, [])).toBe('blog/a-page/index.mdx');
    expect(newPath('A page', folder, { ...type, filePrefix: '{{filePrefix.index}}' }, config, ['blog/001-x.md', 'other/y.md'])).toBe('blog/002-a-page.md');
    expect(newPath('../../etc/passwd', folder, type, config, [])).toBe('blog/etcpasswd.md');
    // The extension's own default puts the date in front.
    expect(newPath('A page', folder, type, { ...config, naming: { ...config.naming, prefix: make({}).naming.prefix } }, [])).toMatch(/^blog\/\d{4}-\d\d-\d\d-a-page\.md$/);
    expect(() => newPath('???', folder, type, config, [])).toThrow('at least one');
  });
  it('makes slugs without stop words', () => {
    expect(slugify('The secrets of a bakery')).toBe('secrets-bakery');
    expect(createSlug('Hello World', { date: '2026-03-04' }, 'blog/x.md', make({}), '/{{fm.date|format:yyyy}}/{{title}}')).toBe('/2026/hello-world');
    // A `$` in a title is text, not a replacement pattern.
    expect(createSlug('Cost $& more', {}, 'x.md', make({}), '{{title}}')).toBe('cost-$&-more');
  });
  it('starts with the fields of the content type', () => {
    const config = make({
      ...folders,
      'taxonomy.dateFormat': 'yyyy-MM-dd',
      'taxonomy.contentTypes': [{ name: 'post', fields: [
        { name: 'title', type: 'string' }, { name: 'slug', type: 'slug', default: '{{slug}}' }, { name: 'date', type: 'datetime', default: '{{now}}' },
        { name: 'draft', type: 'draft' }, { name: 'tags', type: 'tags' }, { name: 'line', type: 'divider' },
        { name: 'seo', type: 'fields', fields: [{ name: 'noindex', type: 'boolean' }] },
      ] }],
    });
    const type = config.contentTypes.find((t) => t.name === 'post')!;
    const data = newFields('Say: "hi"', type, 'blog/say-hi.md', config);
    const text = newFile(data, 'Hello', config);
    const back = parseFile(text);
    expect(back.body).toContain('Hello');
    expect(back.data).toMatchObject({ title: 'Say: "hi"', draft: true, tags: [], seo: { noindex: false }, fmContentType: 'post' });
    expect(String(back.data.date)).toMatch(/^\d{4}-\d\d-\d\d/);
    expect(Object.keys(back.data)).not.toContain('line');
  });
  it('knows where a page is on the site', () => {
    const config = make({ 'content.pageFolders': [{ path: '[[workspace]]/blog', previewPath: '/{{fm.kind}}/{{date|yyyy}}' }] });
    const [folder] = config.folders;
    const [type] = typesFor(folder, config);
    expect(previewPath('blog/loaf.md', { kind: 'bread', date: '2025-06-01' }, type, folder, config)).toBe('/bread/2025/loaf');
    expect(previewPath('blog/loaf.md', { slug: 'custom' }, type, { ...folder, previewPath: undefined }, config)).toBe('/custom');
    expect(previewPath('blog/loaf/index.md', {}, type, { ...folder, previewPath: undefined }, config)).toBe('/loaf');
  });
});

describe('snippets', () => {
  const snippet = { title: 'x', body: '[[&a]] and [[a]][[#b]] ([[b]])[[/b]]', fields: [{ name: 'a', type: 'string', default: 'FM_SELECTED_TEXT' }] } as unknown as Snippet;
  it('asks once per name and leaves text alone', () => {
    expect(snippetFields(snippet).map((f) => f.name)).toEqual(['a', 'b']);
    expect(snippetDefaults(snippet, 'sel')).toEqual({ a: 'sel', b: '' });
    expect(renderSnippet(snippet, { a: '<b> & "c"', b: '' })).toBe('<b> & "c" and &lt;b&gt; &amp; &quot;c&quot;');
    expect(renderSnippet(snippet, { a: '1', b: '2' })).toBe('1 and 1 (2)');
  });
});

describe('data files', () => {
  const yaml = { file: 'a.yml', fileType: 'yaml', title: 'a', id: 'a' } as unknown as DataFile;
  const text = '# top\n- name: A # first\n- name: B # second\n- name: C # third\n';
  const list = () => readData(text, yaml).value as Array<{ name: string }>;
  it('keeps comments with their entry when others move, go or arrive', () => {
    const [a, b, c] = list();
    expect(writeData(text, [a, b, c], yaml)).toBe(text);
    expect(writeData(text, [c, a, b], yaml)).toBe('# top\n- name: C # third\n- name: A # first\n- name: B # second\n');
    expect(writeData(text, [a, c], yaml)).toBe('# top\n- name: A # first\n- name: C # third\n');
    expect(writeData(text, [a, { name: 'N' }, b, c], yaml)).toBe('# top\n- name: A # first\n- name: N\n- name: B # second\n- name: C # third\n');
    expect(writeData(text, [a, { name: 'BB' }, c], yaml)).toBe('# top\n- name: A # first\n- name: BB # second\n- name: C # third\n');
  });
  it('says what is wrong instead of losing data', () => {
    const json = { ...yaml, fileType: 'json' } as DataFile;
    expect(readData('[{', json).problem).toMatch('error');
    expect(readData('"text"', json).problem).toBeTruthy();
    expect(readData('', json).value).toEqual([]);
    expect(writeData('[\n    { "a": 1 }\n]\n', [{ a: 2 }], json)).toBe('[\n    {\n        "a": 2\n    }\n]\n');
  });
});

describe('scripts', () => {
  it('reads what the extension reads', () => {
    expect(readOutput('hello\n', '/w')).toEqual({ kind: 'text', text: 'hello' });
    expect(readOutput('3', '/w')).toEqual({ kind: 'text', text: '3' });
    expect(readOutput('{"frontmatter":{"a":1}}', '/w')).toEqual({ kind: 'fields', fields: { a: 1 } });
    expect(readOutput('{ "frontmatter": { "a": 1, }, /* x */ }', '/w')).toEqual({ kind: 'fields', fields: { a: 1 } });
    expect(readOutput('{"fmAction":"open","fmPath":"/w/x/y.md"}', '/w')).toEqual({ kind: 'open', path: 'x/y.md' });
    expect(readOutput('{"fmAction":"open","fmPath":"javascript:alert(1)"}', '/w')).toMatchObject({ kind: 'open', path: 'javascript:alert(1)' });
    expect(readOutput('{"fmAction":"promptCopilot"}', '/w')).toMatchObject({ kind: 'unsupported' });
  });
  it('offers a script to the content types it is for', () => {
    const { scripts } = make({ 'custom.scripts': [{ title: 'a', script: './a.js', contentTypes: ['post'] }, { title: 'b', script: './b.js' }, { title: 'c', script: './c.js', bulk: true }] });
    expect(scriptsFor(scripts, { name: 'page', fields: [] }).map((s) => s.title)).toEqual(['b']);
    expect(scriptsFor(scripts, { name: 'post', fields: [] }).map((s) => s.title)).toEqual(['a', 'b']);
  });
});

describe('drafts', () => {
  it('turns a rewritten file into the edits that make it', () => {
    const d = withText(freshDraft('x', '---\na: 1 # note\nb: 2\n---\n\nText\n'), '---\na: 3\n---\n\nText\n');
    expect(d.changes).toEqual({ a: 3, b: undefined });
    expect(isDirty(d)).toBe(true);
    expect(isDirty(freshDraft('x', 'Text'))).toBe(false);
    expect(isDirty(freshDraft(null, 'Text'))).toBe(true);
  });
});

describe('media in snippets', () => {
  const [image, video] = [{ title: 'Image snippet', body: '{{< caption "[[&mediaUrl]]" "[[caption]]" >}}' }, { title: 'Video snippet', body: '{{< video "[[&mediaUrl]]" >}}' }] as unknown as Snippet[];
  it('offers the snippet that fits', () => {
    expect(mediaSnippetFor([video, image], 'a.png')).toBe(image);
    expect(mediaSnippetFor([image, video], 'a.mp4')).toBe(video);
    expect(mediaSnippetFor([image], 'a.mp4')).toBeUndefined();
    expect(mediaSnippetFor([image, video], 'a.pdf')).toBeUndefined();
  });
  it('keeps a quote in a caption inside the argument, and the address as it is', () => {
    expect(renderSnippet(image, { mediaUrl: '/a/b.png', caption: 'The "big" one' })).toBe('{{< caption "/a/b.png" "The &quot;big&quot; one" >}}');
  });
  it('finds saved captions by lower-case path, below the site folder', () => {
    const db = JSON.stringify({ static: { '2026': { 'photo.png': { caption: 'Hi', alt: 'A photo', other: 1 }, 'none.png': { other: 1 } } } });
    expect(mediaMeta(db, '')('static/2026/Photo.PNG')).toEqual({ caption: 'Hi', alt: 'A photo' });
    expect(mediaMeta(db, 'site')('site/static/2026/photo.png')?.caption).toBe('Hi');
    for (const path of ['static/2026/none.png', 'static/2026', 'constructor', 'static/x/y/z.png']) {
      expect(mediaMeta(db, '')(path)).toBeUndefined();
    }
    expect(mediaMeta('{ broken', '')('a.png')).toBeUndefined();
  });
});

describe('drafts', () => {
  const info = { path: 'content/a b.md', branch: 'main', base: 'a'.repeat(40), images: ['public/x.png', 'public/y.png'] };
  it('reads back what it wrote', () => {
    expect(readDraftMessage(draftMessage('Hello', info))).toEqual(info);
    expect(readDraftMessage(draftMessage('Hello', { ...info, base: null, images: [] }))).toEqual({ ...info, base: null, images: [] });
    expect(draftMessage('Hello', info)).toContain('[skip ci]');
  });
  it('is not fooled by a title or by other commits', () => {
    expect(readDraftMessage(draftMessage('x\n\nFrontmatter-Page: other.md', info))?.path).toBe(info.path);
    expect(readDraftMessage('Fix a typo')).toBeNull();
    for (const path of ['.github/workflows/a.md', '../a.md', 'package.json', 'a.png']) {
      expect(readDraftMessage(draftMessage('x', { ...info, path }))).toBeNull();
    }
    expect(readDraftMessage(draftMessage('x', { ...info, images: ['build.js'] }))).toBeNull();
  });
  it('has one valid branch per page and target', async () => {
    const names = await Promise.all([['main', 'a/Één post!.md'], ['main', 'b/Één post!.md'], ['next', 'a/Één post!.md'], ['main', '日本.md']].map(([b, p]) => draftBranch(b, p)));
    expect(new Set(names).size).toBe(4);
    names.forEach((n) => expect(n).toMatch(/^frontmatter-drafts\/[a-z0-9-]+-[0-9a-f]{12}$/));
  });
});
