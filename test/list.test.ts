import { describe, expect, it } from 'vitest';
import { pageNumbers, pageOf, statusOf } from '../src/core/list';
import type { SiteConfig } from '../src/core/types';

const config = (type: 'boolean' | 'choice') => ({ draftField: { name: 'draft', type } }) as SiteConfig;
const now = Date.UTC(2026, 0, 10);

describe('list', () => {
  it('shows the numbers around the open page', () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(1, 24)).toEqual([1, 2, null, 24]);
    expect(pageNumbers(4, 24)).toEqual([1, 2, 3, 4, 5, null, 24]);
    expect(pageNumbers(12, 24)).toEqual([1, null, 11, 12, 13, null, 24]);
    expect(pageNumbers(24, 24)).toEqual([1, null, 23, 24]);
    for (let page = 1; page <= 9; page++) {
      const shown = pageNumbers(page, 9).filter((n) => n !== null);
      expect(shown).toEqual([...new Set(shown)].sort((a, b) => a - b));
    }
  });

  it('cuts a list in pages, whatever the address says', () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    expect(pageOf(items, 24, undefined)).toMatchObject({ page: 1, pages: 3, from: 1, to: 24, total: 50 });
    expect(pageOf(items, 24, '3')).toMatchObject({ items: [48, 49], page: 3, from: 49, to: 50 });
    expect(['99', '0', '-2', 'x', '2.7'].map((p) => pageOf(items, 24, p).page)).toEqual([3, 1, 1, 1, 2]);
    expect(pageOf([], 24, '2')).toMatchObject({ items: [], page: 1, pages: 1, from: 0, to: 0 });
  });

  it('knows drafts, scheduled pages and states of the site itself', () => {
    const page = { published: true, date: new Date(now - 1) };
    expect(statusOf(page, config('boolean'), now)).toBe('published');
    expect(statusOf({ ...page, date: null }, config('boolean'), now)).toBe('published');
    expect(statusOf({ ...page, date: new Date(now + 1) }, config('boolean'), now)).toBe('scheduled');
    expect(statusOf({ ...page, draft: 'Draft', date: new Date(now + 1) }, config('boolean'), now)).toBe('draft');
    expect(statusOf({ ...page, draft: 'in review' }, config('choice'), now)).toBe('is:in review');
    expect(statusOf(page, config('choice'), now)).toBe('none');
    expect(statusOf({ ...page, published: false }, config('boolean'), now)).toBe('');
  });
});
