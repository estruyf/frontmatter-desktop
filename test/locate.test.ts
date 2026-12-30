import { describe, expect, it } from 'vitest';
import { type Clicked, locate } from '../src/core/locate';

const body = `import Tip from '../Tip.astro';

This is the loaf we sell out of first. It takes **two days**, most of [which is waiting](https://example.com/which-is-waiting).

![A round loaf](/images/loaf.svg)

## The evening before

- Feed your starter at six
- Mix flour &amp; water, and leave it alone
- Yes

<Tip title="Warm kitchen today">Cut the *overnight* rest.</Tip>

Our country loaf, step by step
`;
const data = { title: 'Our country loaf, step by step', description: 'The bread we have baked every morning.', cover: '/images/cover.png', tags: ['rye'], sections: [{ fieldGroup: 'quote', text: 'Crust first, always.' }] };
const click = (text: string, on = text, more: Partial<Clicked> = {}) => locate({ text, offset: text.indexOf(on) + 1, ...more }, body, data, 'title');
const at = (place: ReturnType<typeof click>) => (place && 'at' in place ? body.slice(place.at.from, place.at.to) : place);

describe('from the preview to the text', () => {
  it('finds a paragraph through its marks, with the cursor in the word', () => {
    const place = click('This is the loaf we sell out of first. It takes two days, most of which is waiting.', 'days');
    expect(at(place)).toBe('This is the loaf we sell out of first. It takes **two days**, most of [which is waiting');
    expect(place && 'cursor' in place && body.slice(place.cursor - 1, place.cursor + 3)).toBe('days');
  });
  it('finds headings, list items and what a component shows', () => {
    expect(at(click('The evening before'))).toBe('The evening before');
    expect(at(click('Mix flour & water, and leave it alone', 'leave'))).toBe('Mix flour &amp; water, and leave it alone');
    expect(at(click('Warm kitchen today'))).toBe('Warm kitchen today');
    expect(at(click('Cut the overnight rest.'))).toBe('Cut the *overnight* rest');
  });
  it('finds fields, also inside blocks', () => {
    expect(click('The bread we have baked every morning.')).toEqual({ field: 'description' });
    expect(click('Crust first, always.')).toEqual({ field: 'sections' });
    expect(click('Rye')).toEqual({ field: 'tags' });
    expect(click(data.title, data.title, { tag: 'h1' })).toEqual({ field: 'title' });
    expect(at(click(data.title, data.title, { tag: 'p' }))).toBe('Our country loaf, step by step');
  });
  it('does not guess with one or two words', () => {
    expect(at(click('Yes'))).toBe('Yes');
    expect(click('waiting')).toBeNull();
    expect(click('About')).toBeNull();
    expect(click('Made with love')).toBeNull();
    expect(click('…')).toBeNull();
  });
  it('finds images, also after a build renamed them', () => {
    const image = (src: string, alt = '') => at(locate({ text: '', offset: 0, src, alt }, body, data, 'title'));
    expect(image('http://localhost:1/images/loaf.svg')).toBe('![A round loaf](/images/loaf.svg)');
    expect(image('http://localhost:1/_image?href=%2F%40fs%2Fsite%2Fimages%2Floaf.svg%3ForigWidth%3D10&w=20')).toBe('![A round loaf](/images/loaf.svg)');
    expect(image('/_astro/x1.webp', 'A round loaf')).toBe('![A round loaf](/images/loaf.svg)');
    expect(image('/_astro/cover.Dk2x_9.webp')).toEqual({ field: 'cover' });
    expect(image('/logo.svg')).toBeNull();
  });
});
