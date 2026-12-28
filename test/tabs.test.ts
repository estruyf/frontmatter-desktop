// Which pages are open as tabs.
import { describe, expect, it } from 'vitest';
import { add, nextTo, NO_TABS, only, rename, step, visit } from '../src/ui/tabs';

describe('tabs', () => {
  it('uses one tab for normal clicks', () => {
    const one = visit(NO_TABS, 'a');
    expect(visit(one, 'b')).toEqual({ paths: ['b'], loose: 'b' });
    expect(visit(one, 'a')).toBe(one);
  });
  it('never takes away what was opened as a tab', () => {
    const two = add(visit(NO_TABS, 'a'), 'b', 'a');
    expect(two).toEqual({ paths: ['a', 'b'], loose: null });
    const three = visit(two, 'c');
    expect(three).toEqual({ paths: ['a', 'b', 'c'], loose: 'c' });
    expect(visit(three, 'd').paths).toEqual(['a', 'b', 'd']);
    expect(visit(add(three, 'c'), 'd').paths).toEqual(['a', 'b', 'c', 'd']);
  });
  it('opens a tab after the one that is shown', () => {
    expect(add({ paths: ['a', 'b'], loose: null }, 'c', 'a').paths).toEqual(['a', 'c', 'b']);
  });
  it('closes, and says which is next', () => {
    const tabs = { paths: ['a', 'b', 'c'], loose: 'b' };
    expect(nextTo(tabs, 'b')).toBe('c');
    expect(nextTo(tabs, 'c')).toBe('b');
    expect(nextTo({ paths: ['a'], loose: null }, 'a')).toBeUndefined();
    expect(only(tabs, (p) => p !== 'b')).toEqual({ paths: ['a', 'c'], loose: null });
    expect(only(tabs, () => true)).toBe(tabs);
  });
  it('steps around the ends', () => {
    const tabs = { paths: ['a', 'b'], loose: null };
    expect([step(tabs, 'b', 1), step(tabs, 'a', -1), step(tabs, undefined, 1), step(tabs, undefined, -1)]).toEqual(['a', 'b', 'a', 'b']);
  });
  it('follows a page to its new name', () => {
    expect(rename({ paths: ['a', 'b'], loose: 'b' }, (p) => (p === 'b' ? 'z' : p))).toEqual({ paths: ['a', 'z'], loose: 'z' });
  });
});
