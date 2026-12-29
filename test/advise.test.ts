// What a site builder's own settings tell, and which suggestions of an AI tool are let through.
import { describe, expect, it } from 'vitest';
import { type Advice, advisePrompt, applyAdvice, readAdvice, type Subject } from '../src/core/advise';
import { ownFolders, ownTypes, readSettings } from '../src/core/settings';
import { gatherSettings } from '../src/core/settingsInfo';
import { newSettings, suggestFolders, suggestImages } from '../src/core/setup';
import type { SettingsInfo } from '../src/core/types';

const look = async (files: Record<string, string>): Promise<SettingsInfo> => {
  const texts: Record<string, string> = {};
  const read = (paths: string[]) => Promise.resolve(paths.forEach((p) => p in files && (texts[p] = files[p])));
  return { branch: 'main', canPush: true, sha: null, ...(await gatherSettings({ paths: Object.keys(files), texts, read, configPath: undefined })) };
};

describe('what a site builder tells', () => {
  const DEFAULT = "+++\ndate = '{{ .Date }}'\ndraft = true\ntitle = '{{ replace .File.ContentBaseName \"-\" \" \" | title }}'\n+++\n";

  it('starts a new Hugo site from its archetype', async () => {
    const info = await look({ 'hugo.toml': "baseURL = 'https://example.org/'\ntitle = 'New'\n", 'archetypes/default.md': DEFAULT, 'content/.gitkeep': '', 'static/.gitkeep': '' });
    expect(info.framework).toEqual({ id: 'hugo', folder: '' });
    expect(info.about?.address).toBeUndefined();
    const [folder, ...more] = suggestFolders(info, []);
    expect(more).toEqual([]);
    expect(folder).toMatchObject({ path: 'content/posts', count: 0, from: 'archetype', previewPath: 'posts' });
    expect(folder.fields.map((f) => `${f.name} ${f.type}`)).toEqual(['date datetime', 'draft draft', 'title string', 'description string', 'tags tags', 'categories categories']);
  });

  it('reads the address, the links and the archetypes of Hugo, and not the pages of a theme', async () => {
    const info = await look({
      'config/_default/hugo.yaml': 'baseURL: https://bakery.dev/\ncontentDir: pages\npermalinks:\n  posts: /blog/:slug/\n  news: /:year/:slug/\n',
      'archetypes/default.md': DEFAULT,
      'archetypes/recipes/index.md': '---\ntitle: "{{ replace .Name "-" " " | title }}"\ndate: {{ .Date }}\nminutes: 20\ncover: cover.jpg\n---\n',
      'pages/posts/a.md': '---\ntitle: A\n---\n',
      'pages/news/b.md': '---\ntitle: B\n---\n',
      'themes/paper/exampleSite/content/posts/x.md': '---\ntitle: X\n---\n',
      'themes/paper/hugo.toml': "baseURL = 'https://theme.dev'\n",
    });
    expect(info.framework).toEqual({ id: 'hugo', folder: '' });
    expect(info.about?.address).toBe('https://bakery.dev');
    const folders = suggestFolders(info, []);
    expect(folders.map((f) => [f.path, f.previewPath, f.from])).toEqual([['pages/news', undefined, 'pages'], ['pages/posts', 'blog', 'pages'], ['pages/recipes', 'recipes', 'archetype']]);
    expect(folders[2].fields.map((f) => `${f.name} ${f.type}`)).toEqual(['title string', 'date datetime', 'minutes number', 'cover image']);
  });

  it('reads the address of an Astro site, but not one in a comment or the usual example', async () => {
    const site = async (code: string) => (await look({ 'astro.config.mjs': code })).about?.address;
    expect(await site("export default defineConfig({ site: 'https://bakery.dev/' })")).toBe('https://bakery.dev');
    expect(await site("export default defineConfig({\n  // site: 'https://old.dev',\n})")).toBeUndefined();
    expect(await site("export default defineConfig({ site: 'https://example.com' })")).toBeUndefined();
  });
});

describe('suggestions of an AI tool', () => {
  const page = (level: string, more = '') => `---\ntitle: T\ndate: 2026-01-01\nlevel: ${level}\nseries: Bread\n${more}---\n`;
  const FILES = { 'hugo.toml': '', 'content/posts/a.md': page('easy'), 'content/posts/b.md': page('hard'), 'content/news/c.md': page('easy'), 'static/images/.gitkeep': '' };
  const subject = async (more: Partial<Subject> = {}): Promise<Subject> => {
    const info = await look(FILES);
    const text = newSettings('hugo', true, suggestFolders(info, []), suggestImages(info, 'hugo', false));
    return { info, collections: [], sources: [{ path: 'frontmatter.json', text }], wish: '', first: true, ...more };
  };
  const say = (list: unknown[]) => `Here you are [as asked]:\n\`\`\`json\n${JSON.stringify(list)}\n\`\`\``;
  const taken = (s: Subject, list: Advice[], others?: string[]) => readSettings(applyAdvice(s.sources, list, others)[0].text)!;

  it('asks with what was found, without the text of pages', async () => {
    const info = await look({ ...FILES, 'content/posts/a.md': `${page('easy')}\nSecret text.` });
    const prompt = advisePrompt({ ...(await subject()), info, wish: 'My talks' });
    expect(prompt).toContain('<wish>My talks</wish>');
    expect(prompt).toContain('"examples":["easy","hard"]');
    expect(prompt).not.toContain('Secret text');
  });

  it('takes over what fits', async () => {
    const s = await subject();
    const { list, left } = readAdvice(say([
      { do: 'changeFolder', path: 'content/news', types: ['posts'], title: 'Latest news', why: 'The same fields.' },
      { do: 'removeType', type: 'news' },
      { do: 'changeField', type: 'posts', name: 'level', set: { type: 'choice', choices: ['easy', 'medium'], title: 'How hard' } },
      { do: 'addFolder', path: 'content/talks', title: 'Talks', types: ['talk'] },
      { do: 'addType', type: { name: 'talk', previewPath: '/talks/', fields: [{ name: 'title', title: 'Title', type: 'string', single: true, required: true }, { name: 'day', type: 'datetime', isPublishDate: true, default: '{{now}}' }] } },
      { do: 'terms', list: 'tags', values: ['bread', 'bread'] },
      { do: 'address', value: 'https://bakery.dev/' },
    ]), s)!;
    expect(left).toBe(0);
    const raw = taken(s, list);
    expect(ownFolders(raw).map((f) => [f.path, f.title, f.contentTypes])).toEqual([['[[workspace]]/content/posts', 'Posts', ['posts']], ['[[workspace]]/content/news', 'Latest news', ['posts']], ['[[workspace]]/content/talks', 'Talks', ['talk']]]);
    expect(ownTypes(raw).map((t) => t.name)).toEqual(['posts', 'talk']);
    // What a page has is always one of the choices.
    expect(ownTypes(raw)[0].fields.find((f) => f.name === 'level')).toMatchObject({ title: 'How hard', type: 'choice', choices: ['easy', 'medium', 'hard'] });
    // A new type knows which date and picture count, also when the tool did not say.
    const plain = readAdvice(say([{ do: 'addType', type: { name: 'recipe', fields: [{ name: 'date', type: 'datetime' }, { name: 'photo', type: 'image' }] } }]), s)!.list[0];
    expect(plain).toMatchObject({ type: { fields: [{ isPublishDate: true, default: '{{now}}' }, { isPreviewImage: true }] } });
    expect(ownTypes(raw)[1]).toMatchObject({ previewPath: 'talks', fields: [{ name: 'title' }, { name: 'day', title: 'day', isPublishDate: true, default: '{{now}}' }] });
    expect(raw).toMatchObject({ 'frontMatter.taxonomy.tags': ['bread'], 'frontMatter.website.host': 'https://bakery.dev' });
  });

  it('leaves out what is not there, does not fit the pages, or runs something', async () => {
    const s = await subject();
    const { list, left } = readAdvice(say([
      { do: 'changeField', type: 'posts', name: 'level', set: { type: 'number' } },
      { do: 'changeField', type: 'posts', name: 'nothing', set: { title: 'X' } },
      { do: 'changeField', type: 'posts', name: 'title', set: { title: 'Title' } },
      { do: 'addField', type: 'posts', field: { name: 'title', type: 'string' } },
      { do: 'addField', type: 'posts', field: { name: '__proto__', type: 'string' } },
      { do: 'addField', type: 'posts', field: { name: 'odd', type: 'customField' } },
      { do: 'addFolder', path: '../elsewhere', title: 'Out', types: ['posts'] },
      { do: 'addFolder', path: 'node_modules/x', title: 'Out', types: ['posts'] },
      { do: 'addFolder', path: 'content/x', title: 'X', types: ['unknown'] },
      { do: 'address', value: 'javascript:alert(1)' },
      { do: 'addScript', script: 'rm.sh' },
      'text',
      { do: 'addField', type: 'posts', field: { name: 'extra', type: 'string', actions: [{ script: 'x.sh' }], default: '{{run}}' } },
      { do: 'addType', type: { name: 'evil', postScript: 'x.sh', fields: [{ name: 'a', type: 'string' }] } },
    ]), s)!;
    expect(list.map((a) => a.do)).toEqual(['addType', 'addField']);
    expect(left).toBe(12);
    expect(JSON.stringify(list)).not.toMatch(/x\.sh|\{\{run/);
  });

  it('removes only for who starts or asks, and never what a folder still needs', async () => {
    const answer = say([{ do: 'removeField', type: 'posts', name: 'series' }, { do: 'removeType', type: 'news' }]);
    expect(readAdvice(answer, await subject({ first: false }))!.list).toEqual([]);
    const s = await subject({ first: false, wish: 'Series can go' });
    const raw = taken(s, readAdvice(answer, s)!.list);
    expect(ownTypes(raw).map((t) => t.name)).toEqual(['posts', 'news']);
    expect(ownTypes(raw)[0].fields.some((f) => f.name === 'series')).toBe(false);
  });

  it('puts each change in the file that has it, and leaves comments alone', () => {
    const sources = [
      { path: 'frontmatter.json', text: '{\n  // Mine\n  "frontMatter.website.host": ""\n}\n' },
      { path: 'types.json', text: '{\n  "frontMatter.taxonomy.contentTypes": [\n    // The blog\n    { "name": "post", "fields": [{ "name": "title", "type": "string" }] }\n  ]\n}\n' },
    ];
    const [main, types] = applyAdvice(sources, [
      { id: '1', why: '', do: 'addField', type: 'post', field: { name: 'series', type: 'string' } },
      { id: '2', why: '', do: 'addFolder', path: 'content/a', title: 'A', types: ['post'], isNew: true },
      { id: '3', why: '', do: 'addFolder', path: 'content/b', title: 'B', types: ['elsewhere'], isNew: true },
    ], ['elsewhere']);
    expect(types.text).toContain('// The blog');
    expect(ownTypes(readSettings(types.text)!)[0].fields).toHaveLength(2);
    expect(main.text).toContain('// Mine');
    expect(ownFolders(readSettings(main.text)!).map((f) => f.title)).toEqual(['A', 'B']);
    // A type that was not chosen takes its folder with it.
    expect(applyAdvice(sources, [{ id: '4', why: '', do: 'addFolder', path: 'c', title: 'C', types: ['gone'], isNew: true }])).toEqual(sources);
  });

  it('knows an answer from none', async () => {
    const s = await subject();
    expect(readAdvice('I can not do that.', s)).toBeNull();
    expect(readAdvice('All is fine: []', s)).toEqual({ list: [], left: 0 });
  });
});
