// Which pages are open as tabs.
import { describe, expect, it } from 'vitest';
import { add, nextTo, NO_TABS, only, rename, step } from '../src/ui/tabs';

describe('tabs', () => {
  it('gives every page one tab', () => {
    const two = add(add(NO_TABS, 'a'), 'b');
    expect(two.paths).toEqual(['a', 'b']);
    expect(add(two, 'a')).toBe(two);
  });
  it('opens a tab after the one that is shown', () => {
    expect(add({ paths: ['a', 'b'] }, 'c', 'a').paths).toEqual(['a', 'c', 'b']);
    expect(add({ paths: ['a', 'b'] }, 'c', 'gone').paths).toEqual(['a', 'b', 'c']);
  });
  it('closes, and says which is next', () => {
    const tabs = { paths: ['a', 'b', 'c'] };
    expect(nextTo(tabs, 'b')).toBe('c');
    expect(nextTo(tabs, 'c')).toBe('b');
    expect(nextTo({ paths: ['a'] }, 'a')).toBeUndefined();
    expect(only(tabs, (p) => p !== 'b')).toEqual({ paths: ['a', 'c'] });
    expect(only(tabs, () => true)).toBe(tabs);
  });
  it('steps around the ends', () => {
    const tabs = { paths: ['a', 'b'] };
    expect([step(tabs, 'b', 1), step(tabs, 'a', -1), step(tabs, undefined, 1), step(tabs, undefined, -1)]).toEqual(['a', 'b', 'a', 'b']);
  });
  it('follows a page to its new name', () => {
    expect(rename({ paths: ['a', 'b'] }, (p) => (p === 'b' ? 'z' : p))).toEqual({ paths: ['a', 'z'] });
  });
});
