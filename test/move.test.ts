import { expect, test } from 'vitest';
import { buildConfig } from '../src/core/config';
import { afterMove, movedTo, nameFromTitle, placesFor, translationsOf, unitOf } from '../src/core/move';

const make = (more: Record<string, unknown> = {}) =>
  buildConfig('frontmatter.json', {
    'frontmatter.json': JSON.stringify({
      'frontMatter.content.pageFolders': [{ title: 'Blog', path: '[[workspace]]/content/blog', defaultLocale: 'en', locales: [{ locale: 'en', title: 'English' }, { locale: 'nl', title: 'Dutch', path: 'nl' }] }, { title: 'Notes', path: '[[workspace]]/content/notes' }],
      'frontMatter.taxonomy.contentTypes': [{ name: 'post', fields: [] }, { name: 'bundle', pageBundle: true, fields: [] }],
      ...more,
    }),
  });
const config = make();
const type = (name: string, c = config) => c.contentTypes.find((t) => t.name === name)!;

test('a page moves by itself, or with the folder it is the index of', () => {
  expect(unitOf('content/notes/a.en.md', type('post'), config)).toEqual({ path: 'content/notes/a.en.md', bundle: false, dir: 'content/notes', name: 'a.en' });
  expect(unitOf('content/notes/2024/bread/index.md', type('bundle'), config)).toEqual({ path: 'content/notes/2024/bread', bundle: true, dir: 'content/notes/2024', name: 'bread' });
  // The index of a folder of the settings stays a file, and so does one in a folder that holds one.
  expect(unitOf('content/notes/index.md', type('bundle'), config).bundle).toEqual(false);
  expect(unitOf('content/blog/nl/index.md', type('bundle'), config).bundle).toEqual(false);
  expect(unitOf('content/notes/_index.md', type('post'), config).bundle).toEqual(false);
});

test('where it ends up, and names that can not be used', () => {
  const file = unitOf('content/notes/a.md', type('post'), config);
  expect(movedTo(file, 'content/blog', ' b ')).toEqual('content/blog/b.md');
  expect(movedTo(unitOf('content/notes/x/index.md', type('bundle'), config), 'content/notes', 'y.z')).toEqual('content/notes/y.z');
  for (const bad of ['', ' ', 'a/b', '../a', '.hidden', 'a?', 'a.']) {
    expect(() => movedTo(file, file.dir, bad), bad).toThrow();
  }
  expect(afterMove('content/x/img/a.png', 'content/x', 'content/y')).toEqual('content/y/img/a.png');
  expect(afterMove('content/xy/a.md', 'content/x', 'content/y')).toEqual('content/xy/a.md');
});

test('the name from the title keeps the date and the number of the page', () => {
  const page = { title: 'New bread!', date: new Date('2021-03-04T12:00:00Z'), data: {} };
  const name = (prefix: string, path: string, kind = 'post') => {
    const c = make({ 'frontMatter.templates.prefix': prefix });
    return nameFromTitle(unitOf(path, type(kind, c), c), page, c.folders.find((f) => f.title === 'Notes'), type(kind, c), c, []);
  };
  expect(name('', 'content/notes/old.md')).toEqual('new-bread');
  expect(name('', 'content/notes/new-bread.md')).toEqual(null);
  expect(name('{{date|yyyy-MM-dd}}', 'content/notes/old.md')).toEqual('2021-03-04-new-bread');
  expect(name('{{filePrefix.index}}', 'content/notes/007-old.md')).toEqual('007-new-bread');
  expect(name('{{year}}/', 'content/notes/2021/old/index.md', 'bundle')).toEqual('new-bread');
  expect(name('{{unknown}}', 'content/notes/old.md')).toEqual(null);
});

test('folders to move to, and the other languages of a page', () => {
  expect(placesFor(['content/notes/2024/a.md', 'content/notes/b/index.md'], config, () => type('bundle'))).toEqual(['content/blog', 'content/blog/nl', 'content/notes', 'content/notes/2024']);
  expect(translationsOf('content/blog/x/a.md', config)).toEqual([{ code: 'nl', locale: 'Dutch', path: 'content/blog/nl/x/a.md' }]);
  expect(translationsOf('content/blog/nl/x/a.md', config)).toEqual([{ code: 'en', locale: 'English', path: 'content/blog/x/a.md' }]);
  expect(translationsOf('content/notes/a.md', config)).toEqual([]);
});
