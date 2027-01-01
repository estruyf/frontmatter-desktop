import { describe, expect, it } from 'vitest';
import { compareTexts } from '../src/core/diff';

describe('comparing two texts', () => {
  it('marks the words in a long line, and leaves out what is the same', () => {
    const rest = Array.from({ length: 10 }, (_, i) => `Line ${i}`).join('\n');
    const blocks = compareTexts(`${rest}\nBake the bread for an hour.`, `${rest}\nBake the loaf for an hour.`);
    expect(blocks[0]).toBe(8);
    expect(blocks[1]).toEqual([
      { sign: ' ', parts: [{ text: 'Line 8', hot: false }], line: 9 },
      { sign: ' ', parts: [{ text: 'Line 9', hot: false }], line: 10 },
      { sign: '-', parts: [{ text: 'Bake the ', hot: false }, { text: 'bread', hot: true }, { text: ' for an hour.', hot: false }], line: 11 },
      { sign: '+', parts: [{ text: 'Bake the ', hot: false }, { text: 'loaf', hot: true }, { text: ' for an hour.', hot: false }], line: 11 },
    ]);
  });
  it('shows a line that has nothing in common as a whole', () => {
    expect(compareTexts('One thing', 'Something else entirely')).toEqual([[{ sign: '-', parts: [{ text: 'One thing', hot: false }], line: 1 }, { sign: '+', parts: [{ text: 'Something else entirely', hot: false }], line: 1 }]]);
  });
  it('finds nothing in the same text, a new or an emptied file is one side', () => {
    expect(compareTexts('a\r\nb\r\n', 'a\nb\n')).toEqual([]);
    expect(compareTexts('', 'a\n')).toEqual([[{ sign: '+', parts: [{ text: 'a', hot: false }], line: 1 }]]);
    expect(compareTexts('a', '')).toEqual([[{ sign: '-', parts: [{ text: 'a', hot: false }], line: 1 }]]);
  });
});
