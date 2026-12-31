import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { placeFindings, readReview } from '../src/core/ai';
import { changeWords, ignoreKey, isEnglish, likelyWords, looksEnglish, readWords } from '../src/core/proof';
import { startLocal } from '../src/local/server';
import { proseOf } from '../src/ui/prose';

it('leaves out what is not prose, and keeps every place', () => {
  const body = 'import Box from "./teh.astro"\n\nSome `teh` text {{< youtube idd="abcz" >}} here.\n\n```js\nconst a = "{{ teh }}";\n```\n\n{{<\n  figure teh\n>}}\n\n<!-- teh note -->\n';
  const { text, skip } = proseOf(body);
  expect(text).toHaveLength(body.length);
  expect(text.split('\n').map((l) => l.length)).toEqual(body.split('\n').map((l) => l.length));
  expect(text).toContain('Some `teh` text `xxx');
  expect(text).toContain('const a = "{{ teh }}";');
  expect(text).not.toMatch(/idd|figure|astro/);
  for (const found of body.matchAll(/teh|idd/g)) {
    expect(skip.some((s) => found.index >= s.from && found.index < s.to), `${found[0]} at ${found.index}`).toBe(true);
  }
});

it('leaves out a shortcode with a link, code or a tag in it', () => {
  const shortcodes = ['{{< quote type="info" text="Read more on: [How I did it](https://example.com/a/)" >}}', '{{< note text="Run `npm start` or <b>wait</b>" >}}', '{{<figure src="a.png" alt="teh">}}'];
  const body = `Before it.\n\n${shortcodes.join('\n\nA [link](https://example.com) here.\n\n')}\n\nAfter it.\n`;
  const { text, skip } = proseOf(body);
  expect(text).toHaveLength(body.length);
  expect(text).not.toMatch(/"|\{\{|How I did it/);
  expect(text).toMatch(/^Before it\.[\s\S]*A \[link\][\s\S]*After it\.\n$/);
  // In order and apart from each other, so that they can be cut out one by one.
  skip.forEach((s, i) => expect(s.from).toBeGreaterThanOrEqual(skip[i - 1]?.to ?? 0));
  for (const shortcode of shortcodes) {
    const from = body.indexOf(shortcode);
    expect(skip).toContainEqual({ from, to: from + shortcode.length });
  }
  // Braces in the text that only end in code further on are no shortcode.
  const open = 'Type {{ to start.\n\n```\na }}\n```\n';
  expect(proseOf(open).text).toBe(open);
});

it('knows English, also with mistakes and names in it', () => {
  expect(looksEnglish('Teh loaf is bakd in an ovn, and it dont need more then an hour of your time.')).toBe(true);
  expect(looksEnglish('Run npm install in VS Code and open GitHub Copilot to start with the agent.')).toBe(true);
  expect(looksEnglish('Short text')).toBe(true);
  for (const text of [
    'Dit is een Nederlandse tekst over het bakken van brood in een oven, want dat is wat we hier doen.',
    'Ceci est un texte français sur la cuisson du pain dans un four, et nous le faisons tous les jours.',
    'Dies ist ein deutscher Text über das Backen von Brot im Ofen, und das machen wir hier jeden Tag.',
    'Este es un texto en español sobre cómo hacer pan en un horno, y lo hacemos aquí todos los días.',
    'Dette er en dansk tekst om at bage brød i en ovn, for det er det vi gør her hver dag.',
  ]) {
    expect(looksEnglish(text), text).toBe(false);
  }
});

it('believes the settings of the site about the language', () => {
  expect(isEnglish('en-GB', 'Dit is een Nederlandse tekst over het bakken van brood.')).toBe(true);
  expect(isEnglish('nl', 'This is the text that you have there.')).toBe(false);
});

it('ignores a remark about one sentence, wherever it goes', () => {
  const message = 'Wrong article.';
  const key = (text: string, word = 'an test') => ignoreKey(text, { from: text.indexOf(word), to: text.indexOf(word) + 2, message });
  const one = key('This is an test. And more.');
  expect(key('Before it. This is an test. Something else.')).toBe(one);
  expect(key('A line\nThis is an test')).toBe(one);
  expect(key('That was an test. And more.')).not.toBe(one);
  expect(ignoreKey('This is an test.', { from: 8, to: 10, message: 'Other' })).not.toBe(one);
});

it('keeps only words that can be words', () => {
  expect(readWords({ words: ['Vite', 'Astro', 'Vite', 'two words', 7, ''], ignored: null })).toEqual({ words: ['Astro', 'Vite'], ignored: [] });
  expect(readWords('nonsense')).toEqual({ words: [], ignored: [] });
  const now = { words: ['Astro'], ignored: ['a'] };
  expect(changeWords(now, { add: 'Hugo', remove: 'Astro' })).toEqual({ words: ['Hugo'], ignored: ['a'] });
  expect(changeWords(now, { again: true })).toEqual({ words: ['Astro'], ignored: [] });
});

it('keeps words that are added at the same moment', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'frontmatter-words-'));
  const app = await startLocal({ dataDir, ui: dataDir, key: 'k', aiTools: [] });
  try {
    const origin = new URL(app.url).origin;
    const first = await fetch(app.url, { redirect: 'manual' });
    const headers = { cookie: first.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), 'content-type': 'application/json', origin };
    const all = await Promise.all(['Astro', 'Hugo', 'Vite'].map((add) => fetch(`${origin}/api/local/words`, { method: 'POST', headers, body: JSON.stringify({ add }) })));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await (await fetch(`${origin}/api/local/words`, { headers })).json()).toEqual({ words: ['Astro', 'Hugo', 'Vite'], ignored: [] });
    expect(JSON.parse(readFileSync(join(dataDir, 'words.json'), 'utf8')).words).toEqual(['Astro', 'Hugo', 'Vite']);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

it('puts the word that was meant first', () => {
  expect(likelyWords('fo', ['fa', 'foe', 'fog'])[0]).toBe('of');
  expect(likelyWords('Fo', ['Fa'])[0]).toBe('Of');
  expect(likelyWords('adn', ['ad', 'add', 'adj'])[0]).toBe('and');
  expect(likelyWords('nto', ['nth', 'no', 'not'])).toEqual(['not', 'no', 'nth']);
  expect(likelyWords('workign', ['working', 'workman'])).toEqual(['working', 'workman']);
  expect(likelyWords('recieve', ['relieve', 'receive'])[0]).toBe('receive');
});

it('reads a review, also with words around it', () => {
  expect(readReview('Sure!\n<review>{"summary": " Fine. ", "findings": [{"quote": "a", "better": "b", "why": "c"}, {"quote": "a", "better": "a"}, {"quote": 1}, null]}</review>')).toEqual({ summary: 'Fine.', findings: [{ quote: 'a', better: 'b', why: 'c' }] });
  expect(readReview('```json\n{"summary": "", "findings": []}\n```')).toEqual({ summary: '', findings: [] });
  expect(readReview('I can not do that.')).toBeNull();
  expect(readReview('{"summary": "x"}')).toBeNull();
});

it('finds the place of each quote, in the order of the page', () => {
  const f = (quote: string) => ({ quote, better: 'x', why: '' });
  const body = 'It is good. `It is good.` It is good. End.';
  expect(placeFindings(body, [f('It is good.'), f('It is good.'), f('not there'), f('End')], [{ from: 12, to: 25 }]).map((p) => p.from)).toEqual([0, 26, 38]);
  // Around code is fine, inside it is not.
  expect(placeFindings('Run `a b` now', [f('Run `a b` now'), f('a b')], [{ from: 4, to: 9 }]).map((p) => p.quote)).toEqual(['Run `a b` now']);
});
