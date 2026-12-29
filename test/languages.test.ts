import { describe, expect, it } from 'vitest';
import { readAbout } from '../src/core/about';
import { buildConfig } from '../src/core/config';
import { newPath } from '../src/core/create';
import { frameworks } from '../src/core/frameworks';
import { addLanguage, changeLanguage, countPages, type Edit, findLanguages, languageFrom, languageLists, languagesOf, problemsOfLanguages, removeLanguage, setMain, turnOff, turnOn } from '../src/core/languages';
import { movedAlong, translationsOf, unitOf } from '../src/core/move';
import { FOLDERS, readSettings } from '../src/core/settings';
import { readTranslation, startTranslation, translatePrompt, wordsIn } from '../src/core/translate';

const source = (path: string, text: string) => ({ path, text, raw: readSettings(text)! });
const [en, nl] = [{ code: 'en', title: 'English', path: '' }, { code: 'nl', title: 'Dutch', path: 'nl' }];
const apply = (sources: Array<ReturnType<typeof source>>, edits: Edit[]) => edits.reduce((all, e) => all.map((s) => (s.path === e.file ? source(s.path, e.change(s.text)) : s)), sources);

describe('the languages in the settings', () => {
  const start = [source('frontmatter.json', '{\n  "frontMatter.framework.id": "astro"\n}\n'), source('folders.json', `{\n  // Mine\n  "${FOLDERS}": [\n    { "title": "Blog", "path": "[[workspace]]/content/blog" }, // The blog\n    { "title": "Notes", "path": "content/notes" }\n  ]\n}\n`)];
  it('are turned on in the file that has each part, and off again', () => {
    const on = apply(start, turnOn(languageLists(start)[0], [en, nl], ['content/blog']));
    expect(on[0].raw['frontMatter.content.i18n']).toEqual([{ title: 'English', locale: 'en', path: '' }, { title: 'Dutch', locale: 'nl', path: 'nl' }]);
    expect(on[1].text).toContain('// The blog');
    expect((on[1].raw[FOLDERS] as object[])[0]).toMatchObject({ defaultLocale: 'en' });
    const [list] = languageLists(on);
    expect(list).toMatchObject({ main: 'en', languages: [en, nl], folders: [{ on: true }, { on: false }] });
    expect(countPages(list, ['content/blog/a.md', 'content/blog/nl/a.md', 'content/blog/x/b.md', 'content/notes/c.md'], '')).toEqual({ en: 2, nl: 1 });
    const off = apply(on, turnOff(list));
    expect(off.map((s) => s.raw)).toEqual(start.map((s) => s.raw));
  });
  it('can be added, changed, taken away, and get another main one', () => {
    let now = apply(start, turnOn(languageLists(start)[0], [en, nl], ['content/blog']));
    now = apply(now, [addLanguage(languageLists(now)[0], { code: 'fr', title: 'French', path: 'nl' })]);
    expect(problemsOfLanguages(languageLists(now)[0])).toHaveLength(1);
    now = apply(now, [changeLanguage(languageLists(now)[0], now, 'fr', 'path', 'fr')]);
    now = apply(now, [changeLanguage(languageLists(now)[0], now, 'en', 'path', 'en')]);
    now = apply(now, setMain(languageLists(now)[0], 'nl'));
    expect(problemsOfLanguages(languageLists(now)[0])).toEqual([]);
    now = apply(now, [removeLanguage(languageLists(now)[0], now, 'en')]);
    expect(languageLists(now)[0]).toMatchObject({ main: 'nl', languages: [{ code: 'nl' }, { code: 'fr', path: 'fr' }] });
  });
  it('can be of one folder', () => {
    const own = [source('a.json', JSON.stringify({ [FOLDERS]: [{ title: 'Docs', path: 'docs', defaultLocale: 'nl', locales: [{ locale: 'nl' }, { locale: 'de', path: 'de' }] }] }))];
    const [shared, docs] = languageLists(own);
    expect(shared.folders).toEqual([]);
    expect(docs).toMatchObject({ own: true, main: 'nl', languages: [{ title: 'Dutch' }, { title: 'German' }] });
    const added = apply(own, [addLanguage(docs, { code: 'fr', title: 'French', path: 'fr' })]);
    expect(languageLists(added)[1].languages).toHaveLength(3);
  });
  it('are known by name and by code', () => {
    expect(languageFrom('dutch')).toEqual({ code: 'nl', title: 'Dutch' });
    expect(languageFrom('nl-be')).toMatchObject({ code: 'nl-BE' });
    expect(languageFrom('qqq')).toBeNull();
    expect(languageFrom('x')).toBeNull();
  });
});

describe('the languages a site has already', () => {
  const folders = languageLists([source('frontmatter.json', JSON.stringify({ [FOLDERS]: [{ title: 'Blog', path: 'content/blog' }] }))])[0].folders;
  const find = (directories: string[], languages?: { codes: string[]; main?: string }) => findLanguages({ path: 'frontmatter.json', directories, about: { languages } as never }, folders);
  it('are found by their folders, but not by one that can be anything', () => {
    expect(find(['content/blog/it'])).toBeNull();
    expect(find(['content/blog/2024', 'content/blog/recipes'])).toBeNull();
    expect(find(['content/blog/nl', 'content/blog/fr'])?.languages.map((l) => l.code)).toEqual(['', 'nl', 'fr']);
    expect(find(['content/blog/nl', 'content/blog/en'])?.languages[0]).toEqual({ code: 'en', title: 'English', path: 'en' });
  });
  it('are found in the settings of the site', () => {
    expect(find([], { codes: ['nl', 'en'], main: 'en' })).toEqual({ from: 'site', languages: [en, nl] });
    const astro = frameworks.find((f) => f.id === 'astro')!;
    const about = (code: string) => readAbout(['astro.config.mjs'], { 'astro.config.mjs': code }, astro, '').languages;
    expect(about("export default defineConfig({ i18n: { defaultLocale: 'en', locales: ['en', { path: 'nl', codes: ['nl-BE', 'nl'] }, 'fr'], routing: { x: ['a'] } } })")).toEqual({ codes: ['en', 'nl', 'fr'], main: 'en' });
    expect(about('export default defineConfig({})')).toBeUndefined();
  });
});

const config = buildConfig('frontmatter.json', {
  'frontmatter.json': JSON.stringify({
    'frontMatter.content.i18n': [{ locale: 'en', title: 'English' }, { locale: 'nl', title: 'Dutch', path: 'nl' }, { locale: 'fr', path: 'fr' }],
    [FOLDERS]: [{ title: 'Blog', path: 'content/blog', defaultLocale: 'en', filePrefix: '{{locale | ignore:en}}' }],
    'frontMatter.taxonomy.fieldGroups': [{ id: 'step', fields: [{ name: 'text', type: 'string', translate: true }] }],
    'frontMatter.taxonomy.contentTypes': [{ name: 'default', fields: [
      { name: 'title', type: 'string' }, { name: 'description', type: 'string' }, { name: 'subtitle', type: 'string', translate: true }, { name: 'code', type: 'string' }, { name: 'draft', type: 'draft', translate: true },
      { name: 'cover', type: 'image' }, { name: 'points', type: 'list', translate: true }, { name: 'seo', type: 'fields', fields: [{ name: 'lead', type: 'string', translate: true }] }, { name: 'steps', type: 'block', fieldGroup: 'step' }] }],
  }),
});

describe('pages in more languages', () => {
  it('belong together by where they are', () => {
    expect(languagesOf(config)).toEqual([{ code: 'en', title: 'English' }, { code: 'nl', title: 'Dutch' }, { code: 'fr', title: 'French' }]);
    expect(translationsOf('content/blog/x/a.md', config).map((t) => t.path)).toEqual(['content/blog/nl/x/a.md', 'content/blog/fr/x/a.md']);
    const type = config.contentTypes[0];
    expect(movedAlong('content/blog/a.md', unitOf('content/blog/a.md', type, config), 'content/blog/b.md', ['content/blog/a.md', 'content/blog/nl/a.md'], config, () => type)).toEqual([{ locale: 'Dutch', page: 'content/blog/nl/a.md', from: 'content/blog/nl/a.md', to: 'content/blog/nl/b.md' }]);
  });
  it('have the code in their name when the settings ask for it', () => {
    const [main, dutch] = config.folders;
    expect(newPath('Bread', main, config.contentTypes[0], config, [])).toBe('content/blog/bread.md');
    expect(newPath('Bread', dutch, config.contentTypes[0], config, [])).toBe('content/blog/nl/nl-bread.md');
  });
});

describe('a translation', () => {
  const text = '---\ntitle: Bread # Mine\ndescription: All about it\nsubtitle: Warm\ncode: x1\ndraft: false\ncover: ./a.png\npoints:\n  - One\n  - Two\nseo:\n  lead: Hello\nsteps:\n  - fieldGroup: step\n    text: Knead\n---\n\nIt is ![good](a.png) and [here](./other.md) and ![out](https://x.dev/a.png).\n';
  const page = { text, path: 'content/blog/a.md', to: 'content/blog/nl/a.md', config, media: ['content/blog/a.png'] };
  const answer = (values: string[], body: string) => `Sure:\n<fm-values>${JSON.stringify(values)}</fm-values>\n<fm-text>${body}</fm-text>`;
  it('is of the fields that say so', () => {
    const data = { title: 'Bread', description: 'D', subtitle: 'Warm', code: 'x1', draft: 'yes', points: ['One', 'Two'], seo: { lead: 'Hello' }, steps: [{ fieldGroup: 'step', text: 'Knead' }] };
    expect(wordsIn(data, config.contentTypes[0].fields, config)).toEqual([['title'], ['description'], ['subtitle'], ['points', 0], ['points', 1], ['seo', 'lead'], ['steps', 0, 'text']]);
    expect(translatePrompt(page, { from: 'English', to: 'Dutch' })).toContain('["Bread","All about it","Warm","One","Two","Hello","Knead"]');
  });
  it('takes the place of the words, and finds the same images', () => {
    const made = readTranslation(answer(['Brood', 'Alles', 'Warm', 'Een', 'Twee', 'Hallo', 'Kneed'], '\nHet is ![goed](a.png) en [hier](./other.md).\n'), page);
    expect(made).toContain('title: Brood # Mine');
    expect(made).toContain('- Twee');
    expect(made).toContain('lead: Hallo');
    expect(made).toContain('text: Kneed');
    expect(made).toContain('code: x1');
    expect(made).toMatch(/cover: \.\.\/a\.png/);
    expect(made).toContain('---\n\nHet is ![goed](../a.png) en [hier](./other.md).\n');
  });
  it('is refused when a part is missing', () => {
    expect(() => readTranslation(answer(['Brood'], 'Tekst'), page)).toThrow(/whole/);
    expect(() => readTranslation(answer(Array(7).fill('x'), ''), page)).toThrow(/whole/);
    expect(() => readTranslation('<fm-values>["x"]</fm-values><fm-text>cut off', page)).toThrow(/whole/);
  });
  it('can start with the original, or without a text', () => {
    const copy = startTranslation(page);
    expect(copy).toContain('title: Bread # Mine');
    expect(copy).toContain('![good](../a.png) and [here](./other.md) and ![out](https://x.dev/a.png)');
    expect(startTranslation(page, true)).toMatch(/---\s*$/);
  });
});
