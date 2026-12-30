// What the Insights dashboard counts, by the rules of the extension: published pages with a
// date that is not in the future. A translation is the same page again, so it is left out.

import type { SiteConfig } from './types';

export interface InsightsPage {
  path: string;
  title: string;
  /** The day in the site's own time zone, as `yyyy-MM-dd`. Empty without a date. */
  day: string;
  date: Date | null;
  /** The draft status, as `draftState` gives it. */
  draft?: string;
  /** Not for pages that were never saved. */
  published: boolean;
  translation: boolean;
  tags: string[];
  categories: string[];
}

export interface Count {
  name: string;
  count: number;
}

export interface Insights {
  posts: InsightsPage[];
  drafts: number;
  scheduled: number;
  undated: number;
  /** Every year from the first post up to now, also those without a post. */
  years: Array<{ year: number; count: number }>;
  perYear: number;
  daysSinceLast: number | null;
}

const DAY = 86_400_000;
export const yearOf = (page: InsightsPage) => Number(page.day.slice(0, 4));
export const monthOf = (page: InsightsPage) => Number(page.day.slice(5, 7)) - 1;

/** With a list of statuses, "published" or the last of the list says that a page is online. */
function isDraft(draft: string | undefined, { draftField }: Pick<SiteConfig, 'draftField'>): boolean {
  return !!draft && (draftField.type !== 'choice' || (draft.toLowerCase() !== 'published' && draft !== draftField.choices?.at(-1)));
}

export function insightsOf(pages: InsightsPage[], config: Pick<SiteConfig, 'draftField'>, now = Date.now()): Insights {
  const own = pages.filter((p) => p.published && !p.translation);
  const ready = own.filter((p) => !isDraft(p.draft, config));
  const dated = ready.filter((p) => p.date);
  const posts = dated.filter((p) => p.date!.getTime() <= now).sort((a, b) => b.date!.getTime() - a.date!.getTime());
  const counts = new Map<number, number>();
  posts.forEach((p) => counts.set(yearOf(p), (counts.get(yearOf(p)) ?? 0) + 1));
  const years: Insights['years'] = [];
  if (posts.length > 0) {
    const last = Math.max(new Date(now).getFullYear(), ...counts.keys());
    for (let year = Math.min(...counts.keys()); year <= last; year++) {
      years.push({ year, count: counts.get(year) ?? 0 });
    }
  }
  return {
    posts,
    drafts: own.length - ready.length,
    scheduled: dated.length - posts.length,
    undated: ready.length - dated.length,
    years,
    perYear: years.length > 0 ? Math.round((posts.length / years.length) * 10) / 10 : 0,
    daysSinceLast: posts.length > 0 ? Math.floor((now - posts[0].date!.getTime()) / DAY) : null,
  };
}

export function yearIn(posts: InsightsPage[], year: number) {
  const own = posts.filter((p) => yearOf(p) === year);
  const months = new Array<number>(12).fill(0);
  own.forEach((p) => months[monthOf(p)]++);
  return {
    posts: own,
    months,
    /** Null for the first year, which has nothing to compare with. */
    before: posts.some((p) => yearOf(p) < year) ? posts.filter((p) => yearOf(p) === year - 1).length : null,
    busiest: own.length > 0 ? months.indexOf(Math.max(...months)) : null,
    active: months.filter((n) => n > 0).length,
  };
}

/** The names used most, most used first. */
export function most(names: string[], limit: number): Count[] {
  const counts = new Map<string, number>();
  names.filter(Boolean).forEach((n) => counts.set(n, (counts.get(n) ?? 0) + 1));
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}
