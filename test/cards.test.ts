import { describe, expect, it } from 'vitest';
import { CARD, CARD_PARTS, cardFields, type CardPart, cardWords, drawsPart, withPart } from '../src/core/cards';
import { buildConfig } from '../src/core/config';
import { refuseSettings } from '../src/core/settings';

const settings = (more: object) => ({ 'frontmatter.json': JSON.stringify(Object.fromEntries(Object.entries(more).map(([k, v]) => [`frontMatter.${k}`, v]))) });
const look = (more: object = {}) => buildConfig('frontmatter.json', settings(more)).cards;
const page = { title: 'Loaf', description: 'Bread', tags: ['rye'], categories: ['food'], data: { sub: 'Slow', count: 0, kinds: ['a', 'b'], odd: { x: 1 } } };

describe('what a card shows', () => {
  it('is the usual without settings, as in the extension', () => {
    expect(look()).toEqual({ title: '', description: '', date: true, state: true, tags: 'tags', scripts: [] });
    expect(cardWords(page, look())).toEqual({ title: 'Loaf', description: 'Bread', tags: ['rye'] });
  });
  it('can be another field, or nothing', () => {
    expect(cardWords(page, look({ [CARD.title]: 'sub', [CARD.description]: 'count', [CARD.tags]: 'kinds' }))).toEqual({ title: 'Slow', description: '0', tags: ['a', 'b'] });
    expect(cardWords(page, look({ [CARD.title]: 'description', [CARD.description]: null, [CARD.tags]: '' }))).toEqual({ title: 'Bread', description: '', tags: [] });
    expect(cardWords(page, look({ [CARD.tags]: 'categories' })).tags).toEqual(['food']);
    expect(look({ [CARD.date]: false, [CARD.state]: false, [CARD.scripts]: ['x', 1] })).toMatchObject({ date: false, state: false, scripts: ['x'] });
  });
  it('is the usual for a page without that field, or with something that is no text', () => {
    expect(cardWords(page, look({ [CARD.title]: 'gone', [CARD.description]: 'odd', [CARD.tags]: 'gone' }))).toEqual({ title: 'Loaf', description: 'Bread', tags: [] });
  });
  it('offers the fields of all page types once', () => {
    const config = { contentTypes: [{ name: 'a', fields: [{ name: 'sub', title: 'Subtitle', type: 'string' }, { name: 'pic', type: 'image' }] }, { name: 'b', fields: [{ name: 'sub', type: 'string' }, { name: 'kinds', type: 'list' }] }] } as never;
    expect(cardFields(config)).toEqual([['sub', 'Subtitle'], ['kinds', 'kinds']]);
    expect(cardFields(config, true)).toEqual([['kinds', 'kinds']]);
  });
  it('can be set on GitHub too, but no script can', () => {
    const { 'frontmatter.json': before } = settings({});
    expect(refuseSettings(before, settings({ [CARD.title]: 'sub', [CARD.date]: false })['frontmatter.json'])).toBeNull();
    expect(refuseSettings(before, settings({ 'extensibility.scripts': ['x.js'] })['frontmatter.json'])).not.toBeNull();
  });
});

describe('a script that draws a card', () => {
  it('works for every part, one after the other, and is safe with a title', async () => {
    const parts = Object.keys(CARD_PARTS) as CardPart[];
    const text = parts.reduce(withPart, '');
    expect(text.match(/const safe/g)).toHaveLength(1);
    const window: { fmExternal?: Record<string, (p: string, d: object) => Promise<string>> } = {};
    new Function('window', text)(window);
    const data = { title: '<b>&', description: 'D', slug: 'loaf', date: '2026-12-29T10:00:00Z', fmTags: ['rye', 'slow'], draft: true };
    const drawn = Object.fromEntries(await Promise.all(parts.map(async (p) => [p, await window.fmExternal![`getCard${p}`]('x.md', data)])));
    expect(drawn).toMatchObject({ Footer: '<span>loaf</span>', Title: '<strong>&#60;b&#62;&#38;</strong>', Tags: '<span>#rye #slow</span>', Status: '<strong>Still writing</strong>', Date: '<span>2026-12-29</span>' });
    expect(drawn.Image).toContain('&#60;b&#62;');
  });
  it('is added to what is there, once', () => {
    const own = "import { registerCardFooter } from 'x';\nregisterCardFooter(async () => 'a');\n// getCardTitle is for later";
    expect([drawsPart(own, 'Footer'), drawsPart(own, 'Title')]).toEqual([true, false]);
    expect(withPart(own, 'Footer')).toBe(own);
    expect(withPart(own, 'Title').startsWith(own)).toBe(true);
    expect(withPart(withPart(own, 'Title'), 'Title')).toBe(withPart(own, 'Title'));
  });
});
