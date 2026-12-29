import { describe, expect, it } from 'vitest';
import { combineLines, isSettled, planCombine } from '../src/core/combine';
import { buildConfig } from '../src/core/config';

const config = buildConfig('frontmatter.json', { 'frontmatter.json': '{}' });
const page = (title: string, body: string, more = '') => `---\ntitle: ${title}\n${more}tags:\n  - bread\n---\n\n${body}\n`;
const start = page('Loaf', '# One\n\nFirst.\n\nSecond.\n\n# Two\n\nThird.', 'description: About bread # keep me\n');

describe('combining two versions', () => {
  it('takes what only one of the two changed', () => {
    const mine = start.replace('title: Loaf', 'title: My loaf').replace('Third.', 'Third, by me.');
    const theirs = start.replace('About bread', 'About rye').replace('First.', 'First, by them.');
    const plan = planCombine({ before: start, mine, theirs }, config);
    expect(plan.clashes).toEqual([]);
    expect(plan.build({})).toBe(theirs.replace('title: Loaf', 'title: My loaf').replace('Third.', 'Third, by me.'));
  });

  it('asks about what both changed, and nothing else', () => {
    const mine = start.replace('title: Loaf', 'title: Mine').replace('Second.', 'Second, by me.').replace('Third.', 'Third, by me.');
    const theirs = start.replace('title: Loaf', 'title: Theirs').replace('Second.', 'Second, by them.');
    const plan = planCombine({ before: start, mine, theirs }, config, { nameOf: (f) => f.toUpperCase() });
    expect(plan.clashes).toMatchObject([
      { id: 'field title', where: 'TITLE', detail: true, mine: 'Mine', theirs: 'Theirs', both: false, own: true },
      { id: 'text 0', where: 'One', detail: false, mine: 'Second, by me.', theirs: 'Second, by them.', both: true },
    ]);
    expect(isSettled(plan, { 'field title': 'mine' })).toBe(false);
    const both = plan.build({ 'field title': 'theirs', 'text 0': 'both' });
    expect(both).toBe(theirs.replace('Second, by them.', 'Second, by me.\n\nSecond, by them.').replace('Third.', 'Third, by me.'));
    expect(plan.build({ 'field title': { own: 'Ours' }, 'text 0': { own: 'Second, by us.' } })).toBe(theirs.replace('title: Theirs', 'title: Ours').replace('Second, by them.', 'Second, by us.').replace('Third.', 'Third, by me.'));
  });

  it('keeps the latest of two dates of the last change, and joins lists', () => {
    const was = '---\nlastmod: 2026-01-01\ntags: [a]\n---\nText.\n';
    const plan = planCombine({ before: was, mine: '---\nlastmod: 2026-03-01\ntags: [a, mine]\n---\nText.\n', theirs: '---\nlastmod: 2026-02-01\ntags: [a, theirs]\n---\nText.\n' }, config, { modified: ['lastmod'] });
    expect(plan.clashes.map((c) => c.id)).toEqual(['field tags']);
    const text = plan.build({ 'field tags': 'both' });
    expect(text).toContain('lastmod: 2026-03-01');
    expect(text.match(/a|theirs|mine/g)).toEqual(expect.arrayContaining(['theirs', 'mine']));
  });

  it('knows that one of the two took a paragraph out', () => {
    const plan = planCombine({ before: start, mine: start.replace('Second.\n\n', ''), theirs: start.replace('Second.', 'Second, better.') }, config);
    expect(plan.clashes).toMatchObject([{ mine: '', theirs: 'Second, better.', both: false }]);
    expect(plan.build({ 'text 0': 'mine' })).toBe(start.replace('Second.\n\n', ''));
    expect(plan.build({ 'text 0': 'theirs' })).toBe(start.replace('Second.', 'Second, better.'));
    expect(plan.build({ 'text 0': { own: 'Other.' } })).toBe(start.replace('Second.', 'Other.'));
  });

  it('works for a page both made, for other files, and for front matter it can not change', () => {
    const made = planCombine({ before: null, mine: page('A', 'Mine.'), theirs: page('B', 'Theirs.') }, config);
    expect(made.clashes).toHaveLength(2);
    expect(made.build({ 'field title': 'theirs', 'text 0': 'theirs' })).toBe(page('B', 'Theirs.'));
    const data = planCombine({ before: '{\n  "a": 1,\n  "b": 1,\n  "c": 1\n}\n', mine: '{\n  "a": 2,\n  "b": 1,\n  "c": 1\n}\n', theirs: '{\n  "a": 1,\n  "b": 1,\n  "c": 3\n}\n' }, config, { page: false });
    expect(data.clashes).toEqual([]);
    expect(JSON.parse(data.build({}))).toEqual({ a: 2, b: 1, c: 3 });
    const toml = (t: string) => `+++\ntitle = "${t}"\n+++\nText.\n`;
    const plan = planCombine({ before: toml('a'), mine: toml('b'), theirs: toml('c') }, config);
    expect(plan.clashes).toHaveLength(1);
    expect(plan.build({ 'text 0': 'theirs' })).toBe(toml('c'));
  });

  it('keeps the line ends of the file', () => {
    const dos = (s: string) => s.replace(/\n/g, '\r\n');
    const plan = planCombine({ before: dos(start), mine: dos(start.replace('First.', 'First, me.')), theirs: dos(start.replace('Third.', 'Third, them.')) }, config);
    expect(plan.build({})).toBe(dos(start.replace('First.', 'First, me.').replace('Third.', 'Third, them.')));
  });

  it('gives back one side exactly when all answers are that side', () => {
    // Random edits: nothing gets lost, whatever changed where.
    let seed = 7;
    const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const edit = (lines: string[], tag: string) => lines.flatMap((l) => [[l], [l], [l], [`${l} ${tag}`], [], [l, tag]][random(6)]);
    for (let i = 0; i < 300; i++) {
      const before = Array.from({ length: random(8) }, () => 'abc'[random(3)]);
      const [mine, theirs] = [edit(before, 'M'), edit(before, 'T')];
      const chunks = combineLines(before, mine, theirs);
      const only = combineLines(before, mine, before);
      expect(only.every((c) => 'same' in c)).toBe(true);
      expect(only.flatMap((c) => ('same' in c ? c.same : []))).toEqual(mine);
      const flat = chunks.flatMap((c) => ('same' in c ? c.same : [...c.mine, ...c.theirs]));
      expect(flat.filter((l) => l.endsWith('M')).length).toBe(mine.filter((l) => l.endsWith('M')).length);
      expect(flat.filter((l) => l.endsWith('T')).length).toBe(theirs.filter((l) => l.endsWith('T')).length);
    }
  });
});
