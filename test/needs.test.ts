import { describe, expect, it } from 'vitest';
import { buildConfig, fieldActions } from '../src/core/config';
import { newFields, newPath, readPlaceholder, scriptsNeeded } from '../src/core/create';
import { readOutput } from '../src/core/scripts';
import type { Field } from '../src/core/types';
import { gitProgram } from '../src/local/files';
import { isOlder } from '../src/local/needs';
import { notHere } from '../runner/server.mjs';
import { show, terminalCommand } from '../src/local/open';

const configOf = (more: object) => buildConfig('frontmatter.json', { 'frontmatter.json': JSON.stringify({ 'frontMatter.content.pageFolders': [{ path: '[[workspace]]/posts' }], ...more }) });

describe('this computer', () => {
  it('compares versions as numbers', () => {
    expect(isOlder('9.10.0', '22.0.0')).toBe(true);
    expect(isOlder('22.23.3', '22.23.4')).toBe(true);
    expect(isOlder('22.23.4', '22.23.4')).toBe(false);
    expect(isOlder('v24.0', '22.23.4')).toBe(false);
  });
  it.runIf(process.platform === 'darwin')('does not count the Git that only opens an installer', () => {
    expect(gitProgram({ PATH: '/usr/bin' }, 'darwin', () => false)).toBeNull();
    expect(gitProgram({ PATH: '/usr/bin' }, 'darwin', () => true)).toBe('git');
    expect(gitProgram({ PATH: '/usr/bin', FM_GIT: '/my/git' }, 'darwin', () => false)).toBe('/my/git');
  });
  it('says that a site needs Node, but only when it is not there', () => {
    expect(notHere('npm run dev', 127, '/nowhere')).toMatch(/needs Node\.js.*Writing and publishing work without it/);
    expect(notHere('hugo server -D', 127, '/nowhere')).toBe('“hugo” is not on this computer, and your site needs it to run here.');
    // npm is there, and what it starts is not.
    expect(notHere('sh run.sh', 127, '/bin')).toBe('');
    expect(notHere('npm run dev', 1, '/nowhere')).toBe('');
  });
  it('gives no folder name to a command line', async () => {
    expect(terminalCommand('cmd', 'C:\\a & calc', 'win32').flat().join(' ')).not.toContain('calc');
    expect(terminalCommand('wt', 'C:\\a; b', 'win32').flat().join(' ')).not.toContain('; b');
    const ran: unknown[] = [];
    await show('/site.app', null, async (...a) => void ran.push(a), 'darwin');
    expect(ran).toEqual([['open', ['-a', 'Finder', '/site.app'], '/site.app']]);
  });
});

describe('placeholders of the site', () => {
  const config = configOf({
    'frontMatter.content.placeholders': [{ id: 'sign', value: 'By {{title}}' }, { id: 'og', script: './og.mjs', command: '~/node' }, { id: 'unused', script: './x.mjs' }],
    'frontMatter.templates.prefix': '{{sign}}',
    'frontMatter.taxonomy.contentTypes': [{ name: 'post', fields: [
      { name: 'title', type: 'string' }, { name: 'by', type: 'string', default: '{{sign}}' }, { name: 'image', type: 'image', default: '{{og}}' },
      { name: 'alt', type: 'string', default: 'Card: {{og}}' }, { name: 'nested', type: 'fields', fields: [{ name: 'list', type: 'list', default: ['{{og}}'] }] },
    ] }],
  });
  const [type] = config.contentTypes;
  it('fills in texts and what scripts printed', () => {
    expect(scriptsNeeded(type.fields, config).map((p) => p.id)).toEqual(['og']);
    // A title or path with a $ is no pattern, and what a script printed is not filled in again.
    expect(newFields('A $& b', type, 'posts/a.md', config, {}, { og: '/{{title}}.png' })).toMatchObject({ by: 'By A $& b', image: '/{{title}}.png', alt: 'Card: /{{title}}.png', nested: { list: ['/{{title}}.png'] } });
    expect(newFields('A', type, 'posts/a.md', config)).toMatchObject({ image: '', alt: 'Card: ' });
  });
  it('are used in the name of a file, when they are a text', () => {
    const named = configOf({ 'frontMatter.content.placeholders': [{ id: 'team', value: 'bakers' }], 'frontMatter.templates.prefix': '{{team}}' });
    expect(newPath('My loaf', named.folders[0], named.contentTypes[0], named, [])).toBe('posts/bakers-my-loaf.md');
  });
  it('reads what a script printed', () => {
    expect(readPlaceholder('/a.png\n')).toBe('/a.png');
    expect(readPlaceholder('one\ntwo\n')).toEqual(['one', 'two']);
    expect(readPlaceholder('{"a":1}')).toEqual({ a: 1 });
    expect(readPlaceholder('{oops}')).toBe('{oops}');
  });
});

it('reads the scripts of a field, and what they give', () => {
  const field = { name: 'tags', type: 'tags', actions: [{ title: 'Update tags', script: './t.mjs', command: 'node' }, { title: 'No script' }, { script: './h.mjs', hidden: true }] } as Field;
  expect(fieldActions(field)).toMatchObject([{ title: 'Update tags', script: './t.mjs', command: 'node', type: 'content' }]);
  expect(fieldActions({ name: 'x', type: 'string', actions: 'no' })).toEqual([]);
  expect(readOutput('{"fmAction":"fieldAction","fmFieldValue":["a","b"]}', '/site')).toEqual({ kind: 'value', value: ['a', 'b'] });
});

it('reads the filters of the list', () => {
  expect(configOf({}).filters).toEqual({ folders: true, tags: true, categories: true, own: [] });
  expect(configOf({ 'frontMatter.content.filters': ['tags', 'author', { title: 'Content Type', name: 'fmContentType' }, null, {}] }).filters).toEqual({ folders: false, tags: true, categories: false, own: [{ title: 'Author', name: 'author' }, { title: 'Content Type', name: 'fmContentType' }] });
});
