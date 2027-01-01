import { expect, it } from 'vitest';
import { linkIdeas, linkIndex } from '../src/core/linkIdeas';

const page = (path: string, title: string, time = 0) => ({ path, title, time });
const pages = [
  page('loaf', 'Our country loaf, step by step'), page('old', 'Front Matter CMS in the past', 1), page('new', 'A look at Front Matter CMS', 2),
  page('a', 'Playwright tests in the morning'), page('b', 'Faster Playwright tests'), page('c', 'Playwright tests and you'), page('d', 'More Playwright tests'),
];
const index = linkIndex(pages);
const ideas = (text: string, leave: string[] = [], taken: Array<{ from: number; to: number }> = []) => linkIdeas(text, taken, index, new Set(leave)).map((i) => [i.words, i.path]);

it('finds the words of a title, over the end of a line too', () => {
  expect(ideas('We sell the Country\nloaf here.')).toEqual([['Country\nloaf', 'loaf']]);
  expect(ideas('The country. Loaf, step by step.')).toEqual([]);
  expect(ideas('A country and a loaf, step by step')).toEqual([]);
});
it('gives the newest page for the same words, and the other one when that is linked already', () => {
  expect(ideas('I made Front Matter CMS.')).toEqual([['Front Matter CMS', 'new']]);
  expect(ideas('I made Front Matter CMS.', ['new'])).toEqual([['Front Matter CMS', 'old']]);
});
it('leaves out what many titles have, and where no link can be', () => {
  expect(ideas('Run your Playwright tests.')).toEqual([]);
  expect(ideas('a country loaf and a country loaf', [], [{ from: 2, to: 14 }])).toEqual([['country loaf', 'loaf']]);
  expect(linkIdeas('a country loaf and a country loaf', [{ from: 0, to: 15 }], index, new Set())[0].from).toBe(21);
  expect(ideas('a country loaf', [], [{ from: 10, to: 14 }])).toEqual([]);
});
