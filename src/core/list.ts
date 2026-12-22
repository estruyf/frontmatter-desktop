// What the content list shows: the state a page is in, and which page of the list is open.

import type { SiteConfig } from './types';

/** A draft, a page that waits for its date, or one people can see. Sites with states of their
 *  own have those instead: `is:<name>`, or `none`. '' for a page that was never published. */
export function statusOf(page: { published: boolean; draft?: string; date: Date | null }, config: SiteConfig, now = Date.now()): string {
  if (!page.published) {
    return '';
  }
  if (config.draftField.type === 'choice') {
    return page.draft ? `is:${page.draft}` : 'none';
  }
  return page.draft ? 'draft' : page.date && page.date.getTime() > now ? 'scheduled' : 'published';
}

export const statusName = (status: string) =>
  ({ published: 'Published', draft: 'Drafts', scheduled: 'Scheduled', none: 'No status', changes: 'Unpublished changes' })[status] ?? status.replace(/^is:/, '');

/** The part of a list on one page. A page that no longer exists becomes the last one. */
export function pageOf<T>(items: T[], size: number, wanted: unknown) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(wanted)) || 1));
  return { items: items.slice((page - 1) * size, page * size), page, pages, from: items.length ? (page - 1) * size + 1 : 0, to: Math.min(items.length, page * size), total: items.length };
}

/** The numbers to show: the first, the last, and those around the open one. null is a gap. */
export function pageNumbers(page: number, pages: number): Array<number | null> {
  const near = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1);
  return near.flatMap((n, i) => {
    const skipped = n - (near[i - 1] ?? 0) - 1;
    // A gap of one number takes as much room as the number.
    return skipped === 0 ? [n] : skipped === 1 ? [n - 1, n] : [null, n];
  });
}
