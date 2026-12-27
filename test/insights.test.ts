import { describe, expect, it } from 'vitest';
import { insightsOf, type InsightsPage, most, yearIn } from '../src/core/insights';

const config = { draftField: { name: 'draft', type: 'boolean' as const } };
const now = Date.UTC(2026, 5, 10);
const page = (day: string, more: Partial<InsightsPage> = {}): InsightsPage => ({ path: day, title: day, day, date: day ? new Date(`${day}T00:00:00Z`) : null, published: true, translation: false, tags: [], categories: [], ...more });

describe('insights', () => {
  it('counts what is online, and shows quiet years', () => {
    const all = insightsOf([page('2023-12-31'), page('2026-06-08'), page('2026-01-02'), page('2026-07-01'), page(''), page('2025-01-01', { draft: 'Draft' }), page('2025-01-01', { translation: true }), page('2025-01-01', { published: false })], config, now);
    expect(all).toMatchObject({ drafts: 1, scheduled: 1, undated: 1, daysSinceLast: 2, perYear: 0.8 });
    expect(all.years).toEqual([{ year: 2023, count: 1 }, { year: 2024, count: 0 }, { year: 2025, count: 0 }, { year: 2026, count: 2 }]);
    expect(yearIn(all.posts, 2026)).toMatchObject({ before: 0, busiest: 0, active: 2 });
    expect(yearIn(all.posts, 2023)).toMatchObject({ before: null, busiest: 11 });
    expect(insightsOf([], config, now)).toMatchObject({ years: [], perYear: 0, daysSinceLast: null });
  });
  it('takes the last of a list of statuses as published', () => {
    const choice = { draftField: { name: 'status', type: 'choice' as const, choices: ['idea', 'busy', 'live'] } };
    const all = insightsOf([page('2026-01-01', { draft: 'live' }), page('2026-01-01', { draft: 'Published' }), page('2026-01-01'), page('2026-01-01', { draft: 'idea' })], choice, now);
    expect([all.posts.length, all.drafts]).toEqual([3, 1]);
  });
  it('puts the most used first', () => expect(most(['b', 'a', 'c', 'c', ''], 2)).toEqual([{ name: 'c', count: 2 }, { name: 'a', count: 1 }]));
});
