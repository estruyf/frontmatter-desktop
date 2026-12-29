import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { readData, writeData } from '../src/core/data';
import { addDataFile, changeDataFile, DATA_FILES, dataFolder, fieldsOf, forgetDataFile, guessSchema, looksLikeData, misfits, moveValues, newField, objectSchema, placeOfData, problemsOf, refusePath, sourcesOf, STARTS } from '../src/core/dataForm';
import { readSettings } from '../src/core/settings';
import type { Schema, SettingsInfo } from '../src/core/types';

// As on a real blog: groups, lists of groups, and things this app has no control for.
const SPEAKING: Schema & Record<string, unknown> = {
  title: 'Speaking', type: 'object', required: ['title', 'href'],
  properties: {
    title: { type: 'string', minLength: 3 } as Schema,
    description: { type: 'string', multiline: true },
    seats: { type: 'integer', default: 5 },
    level: { type: 'number', enum: [100, 200] },
    event: { type: 'object', properties: { name: { type: 'string' }, link: { type: 'string', format: 'uri' } } },
    links: { type: 'array', title: 'Links', items: { type: 'object', properties: { title: { type: 'string' } } } },
    odd: { oneOf: [{ type: 'string' }] } as Schema,
    grid: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
  },
};
const info = (text: string, others: SettingsInfo['others'] = []): SettingsInfo => ({ branch: 'main', canPush: true, path: 'frontmatter.json', sha: 'x', text, others, folders: [], scripts: [], data: [], directories: ['src/data'], framework: { id: 'astro', folder: '' }, astro: null });

describe('the form of a data file', () => {
  it('writes back what it read', () => {
    expect(objectSchema(fieldsOf(SPEAKING), SPEAKING)).toEqual(SPEAKING);
    expect(Object.keys(objectSchema(fieldsOf(SPEAKING), SPEAKING).properties!)).toEqual(Object.keys(SPEAKING.properties!));
  });

  it('makes a schema from fields', () => {
    const fields = [
      newField('text', { title: 'Title', name: 'title', required: true }),
      newField('group', { title: 'Event', name: 'event', fields: [newField('text', { name: 'name' }), newField('long', { name: 'about' }), newField('number', { name: 'seats' })] }),
      newField('choice', { name: 'level', many: true, choices: ['Easy', ' ', 'Hard'] }),
      newField('date', { name: 'day' }), newField('image', { name: 'photo' }),
    ];
    expect(objectSchema(fields)).toEqual({
      type: 'object', required: ['title'],
      properties: {
        title: { type: 'string', title: 'Title' },
        event: { type: 'object', title: 'Event', properties: { name: { type: 'string' }, about: { type: 'string', multiline: true }, seats: { type: 'number' } } },
        level: { type: 'array', items: { type: 'string', enum: ['Easy', 'Hard'] } },
        day: { type: 'string', format: 'date' }, photo: { type: 'string', format: 'image' },
      },
    });
    expect(problemsOf(fields)).toEqual([]);
    STARTS.forEach((s) => expect(problemsOf(s.fields())).toEqual([]));
  });

  it('says what is missing', () => {
    expect(problemsOf([])).toHaveLength(1);
    expect(problemsOf([newField('text'), newField('choice', { name: 'a' }), newField('group', { name: 'a' }), newField('text', { name: '12' })])).toHaveLength(5);
  });

  it('takes values along when a field changes', () => {
    const fields = fieldsOf(SPEAKING);
    const by = (n: string) => fields.find((f) => f.was === n)!;
    by('title').name = 'name';
    by('description').many = true;
    by('links').many = false;
    by('event').fields[1].name = 'url';
    const entry = { title: 'A', extra: 1, description: 'x', links: [{ title: 'one' }], event: { name: 'E', link: 'https://e' } };
    const moved = moveValues([entry], fields) as object[];
    expect(moved).toEqual([{ name: 'A', extra: 1, description: ['x'], links: { title: 'one' }, event: { name: 'E', url: 'https://e' } }]);
    // Saving failed halfway and is tried again.
    expect(moveValues(moved, fields)).toEqual(moved);
    // More than one can't become one: nothing is thrown away.
    expect(moveValues({ links: [{ title: '1' }, { title: '2' }] }, fields)).toEqual({ links: [{ title: '1' }, { title: '2' }] });
    // Two names that change places, and a name that is taken.
    const [a, b] = fieldsOf({ properties: { a: { type: 'string' }, b: { type: 'string' } } });
    expect(moveValues({ a: 1, b: 2 }, [{ ...a, name: 'b' }, { ...b, name: 'a' }])).toEqual({ b: '1', a: '2' });
    expect(moveValues({ a: 'x', c: 'y' }, [{ ...a, name: 'c' }])).toEqual({ a: 'x', c: 'y' });
  });

  it('guesses the fields of a file', () => {
    const { items } = guessSchema([{ day: '2026-01-02', url: 'https://a.b', pic: '/x.png', n: 1 }, { day: '2026-01-03', url: '', tags: ['a'] }]);
    expect(items!.properties).toEqual({ day: { type: 'string', format: 'date' }, url: { type: 'string', format: 'uri' }, pic: { type: 'string', format: 'image' }, n: { type: 'number' }, tags: { type: 'array', items: { type: 'string' } } });
    expect(guessSchema(['2026-01-02', 'soon']).items).toEqual({ type: 'string' });
    expect(misfits([{ n: 'x' }], { type: 'array', items: items })).toBe(true);
  });

  it('knows which paths are fine', () => {
    expect(refusePath('src/data/a.json', '')).toBeNull();
    for (const p of ['../a.json', 'data/a.js', '.github/a.yml', 'package.json', 'data/.json', 'tsconfig.app.json', '.vscode/x.json']) {
      expect(refusePath(p, ''), p).not.toBeNull();
    }
    expect(looksLikeData('.frontmatter/data/speaking.json')).toBe(true);
    expect(looksLikeData('.frontmatter/config/data/files/a.json')).toBe(false);
    expect(dataFolder(info('{}'), { dataFiles: [] })).toBe('src/data');
  });

  it('adds to the settings, changes only what is different, and takes it out again', () => {
    const start = '{\n  // ours\n  "frontMatter.website.host": "x"\n}\n';
    const form = { title: 'My team', single: false, fields: STARTS[1].fields() };
    const { text } = addDataFile(info(start), form, 'src/data/team.json');
    expect(text).toContain('// ours');
    expect((readSettings(text)![DATA_FILES] as object[])[0]).toMatchObject({ id: 'my-team', title: 'My team', file: '[[workspace]]/src/data/team.json', fileType: 'json', labelField: 'name' });
    const config = buildConfig('frontmatter.json', { 'frontmatter.json': text });
    const noted = text.replace('"role": {', '"role": { // what they do');
    const place = placeOfData(sourcesOf(info(noted)), config.dataFiles[0], config, '')!;
    const fields = fieldsOf(config.dataFiles[0].schema);
    expect(changeDataFile(place, { ...form, fields, label: 'name' }, config.dataFiles[0].schema)).toEqual([]);
    fields[0].name = 'fullName';
    const [next] = changeDataFile(place, { ...form, title: 'Us', fields: [...fields, newField('number', { name: 'age' })], label: 'name' }, config.dataFiles[0].schema);
    const item = (readSettings(next.text)![DATA_FILES] as Array<{ title: string; labelField: string; schema: Schema }>)[0];
    expect(item).toMatchObject({ title: 'Us', labelField: 'fullName' });
    expect(Object.keys(item.schema.properties!)).toEqual(['fullName', 'role', 'photo', 'about', 'links', 'age']);
    const more = changeDataFile(place, { ...form, fields: [...fieldsOf(config.dataFiles[0].schema), newField('number', { name: 'age' })], label: 'name' }, undefined)[0].text;
    expect(more).toContain('// what they do');
    expect(readSettings(forgetDataFile(place))![DATA_FILES]).toEqual([]);
  });

  it('finds the form in other files, in a folder and in a shared type', () => {
    const others: SettingsInfo['others'] = [
      { path: 'cfg/data.json', sha: '1', kind: 'extends', text: JSON.stringify({ 'frontMatter.data.files': [{ id: 'a', file: '[[workspace]]/d/a.json', type: 't' }], 'frontMatter.data.folders': [{ id: 'f', path: '[[workspace]]/team/', schema: { type: 'object', properties: {} } }] }) },
      { path: '.frontmatter/config/data/types/t.json', sha: '2', kind: 'split', text: '{ "id": "t", "schema": { "type": "object", "properties": { "x": { "type": "string" } } } }' },
    ];
    const main = '{ "frontMatter.extends": ["cfg/data.json"] }';
    const config = buildConfig('frontmatter.json', { 'frontmatter.json': main, ...Object.fromEntries(others!.map((o) => [o.path, o.text])) });
    config.dataFiles.push(...['team/a.json', 'team/b.json'].map((p) => ({ id: p, title: p, file: p, fileType: 'json' as const, schema: { type: 'object' } })));
    const sources = sourcesOf(info(main, others));
    const typed = placeOfData(sources, config.dataFiles[0], config, '')!;
    expect(typed).toMatchObject({ shared: 'type', source: { path: 'cfg/data.json' }, schema: { source: { path: '.frontmatter/config/data/types/t.json' }, path: ['schema'] } });
    const inFolder = placeOfData(sources, config.dataFiles[1], config, '')!;
    expect(inFolder.shared).toBe('folder');
    expect(inFolder.files.map((d) => d.file)).toEqual(['team/a.json', 'team/b.json']);
    expect(placeOfData(sourcesOf(info('{}')), config.dataFiles[0], config, '')).toBeNull();
  });

  it('writes the first entry of an empty YAML file on lines of its own', () => {
    const file = { id: '', title: '', file: 'a.yml', fileType: 'yaml' as const };
    expect(readData('[]\n', file).value).toEqual([]);
    expect(writeData('[]\n', [{ a: 'b' }], file)).toBe('- a: b\n');
  });
});
