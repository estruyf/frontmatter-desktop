import { isAllowed, secureUrl } from '../src/core/access';
import { describe, expect, it } from 'vitest';
import { buildConfig, configFiles, findConfigFile, folderFor } from '../src/core/config';
import { formatDate, fromInput, isDateOnly, parseDate, toInput } from '../src/core/dates';
import { contentTypeFor, isVisible, missingRequired } from '../src/core/fields';
import { imageMarkdown, imageValue, resolveImage, uploadPath } from '../src/core/media';
import { isWritablePath, join, relative } from '../src/core/paths';
import type { Field } from '../src/core/types';

const make = (settings: object, extra: Record<string, string> = {}, path = 'frontmatter.json') =>
  buildConfig(path, { [path]: JSON.stringify(Object.fromEntries(Object.entries(settings).map(([k, v]) => [`frontMatter.${k}`, v]))), ...extra });
const type = (name: string, more = {}) => ({ name, fields: [{ name: 'title', type: 'string' as const }], ...more });

describe('paths', () => {
  it('only lets content and images be written', () => {
    for (const p of ['content/a.md', 'src/a b/ü.mdx', 'public/x.PNG', '.frontmatter/templates/x.md']) {
      expect(isWritablePath(p), p).toBe(true);
    }
    for (const p of ['.github/workflows/x.yml', '.github/a.md', 'a/.git/x.md', '.GitHub/x.md', '../a.md', 'a/../b.md', '/a.md', 'a//b.md', './a.md', 'package.json', 'x.svg', 'a.js', 'a\\b.md', 'a\n.md', 'node_modules/x/a.md', '', 'a.md/']) {
      expect(isWritablePath(p), p).toBe(false);
    }
  });
  it('joins and relates', () => {
    expect(join('a', '../..')).toBeNull();
    expect(relative('src/content/blog', 'src/assets/a.png')).toBe('../../assets/a.png');
    expect(relative('a', 'a/b.png')).toBe('b.png');
  });
});

describe('config', () => {
  it('reads JSON with comments and trailing commas', () => {
    expect(buildConfig('frontmatter.json', { 'frontmatter.json': '{ // c\n "frontMatter.taxonomy.tags": ["b","a",], }' }).tags).toEqual(['a', 'b']);
    expect(() => buildConfig('frontmatter.json', { 'frontmatter.json': '{ nope' })).toThrow(/valid JSON/);
  });
  it('prefers the config nearest the root', () => {
    const paths = ['a/b/frontmatter.json', 'a/frontmatter.json', 'node_modules/frontmatter.json', 'a/.frontmatter/config/content/pagefolders/x.json', '.frontmatter/config/y.json'];
    expect(findConfigFile(paths)).toBe('a/frontmatter.json');
    expect(configFiles(paths, 'a/frontmatter.json')).toEqual(['a/frontmatter.json', 'a/.frontmatter/config/content/pagefolders/x.json']);
  });
  it('merges split and extended files, with the main file winning', () => {
    const c = make({ extends: ['./base.json', 'https://x.test/a.json'], 'taxonomy.contentTypes': [type('post', { pageBundle: true })] }, {
      'base.json': JSON.stringify({ 'frontMatter.taxonomy.contentTypes': [type('post'), type('base')], 'frontMatter.taxonomy.dateFormat': 'yyyy' }),
      '.frontmatter/config/taxonomy/contenttypes/split.json': JSON.stringify(type('split')),
      '.frontmatter/database/taxonomyDb.json': '{"taxonomy":{"tags":["db"]}}',
    });
    expect(c.contentTypes.map((t) => [t.name, !!t.pageBundle])).toEqual([['post', true], ['base', false], ['split', false]]);
    expect(c).toMatchObject({ dateFormat: 'yyyy', tags: ['db'] });
    expect(c.notices).toHaveLength(1);
  });
  it('matches folders: nesting, wildcards, exclusions, locales, subfolder configs', () => {
    const c = make({
      'content.pageFolders': [
        { title: 'All', path: '[[workspace]]/content', excludePaths: ['_drafts', '*.tmp.md'] },
        { title: 'Blog', path: '[[workspace]]/content/blog' },
        { title: 'Flat', path: 'flat', excludeSubdir: true },
        { title: 'Wild', path: 'docs/*/guide' },
        { title: 'I18n', path: 'i18n', defaultLocale: 'en', locales: [{ locale: 'en' }, { locale: 'nl', title: 'Dutch', path: 'nl' }] },
      ],
    }, {}, 'site/frontmatter.json');
    const title = (p: string) => folderFor(p, c)?.title;
    expect(title('site/content/a.md')).toBe('All');
    expect(title('site/content/blog/2024/a.mdx')).toBe('Blog');
    expect(title('site/content/_drafts/a.md')).toBeUndefined();
    expect(title('site/content/a.tmp.md')).toBeUndefined();
    expect(title('site/content/a.png')).toBeUndefined();
    expect(title('site/contents/a.md')).toBeUndefined();
    expect(title('site/flat/a.md')).toBe('Flat');
    expect(title('site/flat/x/a.md')).toBeUndefined();
    expect(title('site/docs/v1/guide/x/a.md')).toBe('Wild');
    expect(title('site/docs/v1/a.md')).toBeUndefined();
    expect(folderFor('site/i18n/nl/a.md', c)?.locale).toBe('Dutch');
    expect(folderFor('site/i18n/a.md', c)?.locale).toBe('English');
  });
});

describe('fields', () => {
  const c = make({
    'taxonomy.contentTypes': [type('default'), type('post'), { name: 'group', fields: [{ name: 'x', type: 'fieldCollection', fieldGroup: 'g' }] }],
    'taxonomy.fieldGroups': [{ id: 'g', fields: [{ name: 'inner', type: 'string' }] }],
    'content.pageFolders': [{ path: 'blog', contentTypes: ['post'] }, { path: 'mixed', contentTypes: ['post', 'group'] }],
  });
  it('picks the content type the way the extension does', () => {
    expect(contentTypeFor({}, 'blog/a.md', c).name).toBe('post');
    expect(contentTypeFor({ type: 'group' }, 'blog/a.md', c).name).toBe('group');
    expect(contentTypeFor({ type: 'unknown' }, 'blog/a.md', c).name).toBe('default');
    expect(contentTypeFor({}, 'mixed/a.md', c).name).toBe('default');
    expect(contentTypeFor({ fmContentType: 'group' }, 'a.md', c).fields.map((f) => f.name)).toEqual(['inner']);
  });
  it('follows when clauses', () => {
    const fields: Field[] = [
      { name: 'kind', type: 'string', default: 'Video' },
      { name: 'url', type: 'string', required: true, when: { fieldRef: 'kind', operator: 'eq', value: 'video', caseSensitive: false } },
      { name: 'len', type: 'number', when: { fieldRef: 'url', operator: 'neq', value: 'x' } },
    ];
    expect(isVisible(fields[1], {}, fields)).toBe(true);
    expect(isVisible(fields[1], { kind: 'text' }, fields)).toBe(false);
    expect(isVisible(fields[2], { kind: 'text' }, fields)).toBe(false);
    expect(missingRequired(fields, {})).toEqual(['url']);
    expect(missingRequired(fields, { kind: 'text' })).toEqual([]);
  });
});

describe('dates', () => {
  const utc = { timezone: 'UTC' };
  it('keeps the day whatever zone the browser is in', () => {
    const ny = { format: 'YYYY-MM-DD', timezone: 'America/New_York' };
    expect(toInput(parseDate('2024-01-05', ny)!, true, ny.timezone)).toBe('2024-01-05');
    expect(fromInput('2024-01-05', '', ny)).toBe('2024-01-05');
  });
  it('writes the format of the site, or of the value it replaces', () => {
    expect(fromInput('2024-01-05T10:30', '', utc)).toBe('2024-01-05T10:30:00.000Z');
    expect(fromInput('2024-01-06', '2024-01-05', utc)).toBe('2024-01-06');
    expect(fromInput('2024-07-05T10:30', '', { format: "yyyy-MM-dd'T'HH:mm:ssxxx", timezone: 'Europe/Brussels' })).toBe('2024-07-05T10:30:00+02:00');
    expect(formatDate(new Date('2024-01-05T10:30:00Z'), '', { format: 'dd/MM/yyyy', timezone: 'UTC' })).toBe('05/01/2024');
  });
  it('reads common shapes', () => {
    const iso = (v: string, f?: string) => parseDate(v, { format: f, timezone: 'UTC' })?.toISOString();
    expect(iso('2024-01-05 10:30:00 +0100')).toBe('2024-01-05T09:30:00.000Z');
    expect(iso('2024-01-05T10:30')).toBe('2024-01-05T10:30:00.000Z');
    expect(iso('05/01/2024', 'dd/MM/yyyy')).toBe('2024-01-05T00:00:00.000Z');
    expect(iso('soon')).toBeUndefined();
  });
  it('knows when there is no time', () => {
    expect([isDateOnly('', 'yyyy-MM-dd'), isDateOnly('', 'MMM d, yyyy'), isDateOnly('', 'yyyy-MM-dd HH:mm'), isDateOnly('2024-01-05')]).toEqual([true, true, false, true]);
  });
});

describe('images', () => {
  const post = type('post');
  const c = make({ 'content.publicFolder': 'public', 'content.pageFolders': [{ path: 'content' }] });
  const files = ['public/img/a.png', 'content/b/b.png', 'public/my pic.png'];
  const exists = (p: string) => files.includes(p);
  it('finds the file behind a value', () => {
    expect(resolveImage('/img/a.png', 'content/x.md', c, exists)).toBe('public/img/a.png');
    expect(resolveImage('b.png?x#y', 'content/b/index.md', c, exists)).toBe('content/b/b.png');
    expect(resolveImage('/my%20pic.png', 'content/x.md', c, exists)).toBe('public/my pic.png');
    expect(resolveImage('https://x.test/a.png', 'content/x.md', c, exists)).toBeNull();
    expect(resolveImage('../../../../etc/x.png', 'content/x.md', c, exists)).toBeNull();
  });
  it('writes what the extension writes', () => {
    expect(imageValue('public/img/a.png', 'content/x.md', post, c)).toBe('/img/a.png');
    expect(imageValue('content/b/b.png', 'content/b/index.md', type('p', { pageBundle: true }), c)).toBe('b.png');
    const astro = make({ 'content.publicFolder': { path: 'src/assets', relative: true } });
    expect(imageValue('src/assets/a.png', 'src/content/blog/x.md', post, astro)).toBe('../../assets/a.png');
  });
  it('names uploads safely', () => {
    expect(uploadPath('public', 'Été (1) foo.PNG', exists)).toBe('public/Ete-1-foo.png');
    expect(uploadPath('public/img', 'a.png', exists)).toBe('public/img/a-1.png');
    expect(uploadPath('public', '../../x.png', exists)).toBe('public/x.png');
    expect(imageMarkdown('/a b(1).png', 'x]y')).toBe('![xy](/a%20b%281%29.png)');
  });
});

describe('who may use the app', () => {
  it('knows the people on the list, however it is written', () => {
    for (const list of ['octocat, hubot', '@Octocat\nhubot', ' hubot  octocat,']) {
      expect(isAllowed(list, 'OctoCat', false)).toBe(true);
      expect(isAllowed(list, 'octo', false)).toBe(false);
      expect(isAllowed(list, '', false)).toBe(false);
      expect(isAllowed(list, 'stranger', true), 'also on your own computer').toBe(false);
    }
  });
  it('is closed online without a list, and open for * or locally', () => {
    for (const list of [undefined, '', ' , ']) {
      expect(isAllowed(list, 'octocat', false)).toBe(false);
      expect(isAllowed(list, 'octocat', true)).toBe(true);
    }
    expect(isAllowed('*', 'octocat', false)).toBe(true);
  });
});

describe('encryption', () => {
  it('is asked for everywhere but on your own computer', () => {
    expect(secureUrl('http://app.example.com/app?repo=a/b&x=1')).toBe('https://app.example.com/app?repo=a/b&x=1');
    expect(secureUrl('http://localhost.example.com/')).toBe('https://localhost.example.com/');
    for (const own of ['https://app.example.com/', 'http://localhost:4330/app', 'http://127.0.0.1:4322/', 'http://[::1]:4330/']) {
      expect(secureUrl(own), own).toBeNull();
    }
  });
});
