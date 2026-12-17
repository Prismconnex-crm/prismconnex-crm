import { describe, expect, it } from 'vitest';
import { findShowEvents } from '../../lib/find-shows/catalog';
import { DEFAULT_FILTERS } from '../../lib/find-shows/results-state';
import { searchFindShowEvents } from '../../lib/find-shows/search-events';
import { sortLatestYearFirst } from '../../lib/find-shows/sort-events';
import type { FindShowEvent, FindShowFilters } from '../../types/find-shows';

/** What the page shows for a set of filters, before it is cut into pages. */
const results = (filters: Partial<FindShowFilters> = {}) => {
  const all = { ...DEFAULT_FILTERS, ...filters };
  return sortLatestYearFirst(searchFindShowEvents(findShowEvents, all), all.startMonth);
};

const at = (slug: string, startDate: string) =>
  ({ slug, startDate, startMonth: startDate.slice(0, 7) }) as FindShowEvent;

const slugs = (events: FindShowEvent[]) => events.map((event) => event.slug);

function expectLatestYearFirst(events: FindShowEvent[]) {
  expect(events.length).toBeGreaterThan(0);
  for (let i = 1; i < events.length; i += 1) {
    const [previous, current] = [events[i - 1].startDate, events[i].startDate];
    const [previousYear, currentYear] = [previous.slice(0, 4), current.slice(0, 4)];
    expect(previousYear > currentYear || (previousYear === currentYear && previous <= current)).toBe(true);
  }
}

describe('Find Shows default order', () => {
  it('puts whatever year is latest first, and January to December within each year', () => {
    const events = [at('a', '2026-11-02'), at('b', '2031-12-01'), at('c', '2027-03-05'), at('d', '2031-01-09'), at('e', '2026-01-20')];
    expect(slugs(sortLatestYearFirst(events))).toEqual(['d', 'b', 'c', 'e', 'a']);
  });

  it('keeps the incoming order for events starting on the same day', () => {
    expect(slugs(sortLatestYearFirst([at('z', '2027-01-01'), at('a', '2027-01-01')]))).toEqual(['z', 'a']);
  });

  it('orders the whole catalog without losing, adding or reordering its own records', () => {
    const before = slugs(findShowEvents);
    const sorted = results();
    expectLatestYearFirst(sorted);
    expect(slugs(sorted).sort()).toEqual([...before].sort());
    expect(slugs(findShowEvents)).toEqual(before);
  });

  it('holds with region, country, category and search, alone and combined', () => {
    for (const filters of [
      { region: 'Europe' },
      { region: 'Europe', country: 'Germany' },
      { category: 'Food' },
      { query: 'expo' },
      { region: 'Europe', country: 'Germany', category: 'Food', query: 'food' },
    ] as Partial<FindShowFilters>[]) {
      expectLatestYearFirst(results(filters));
    }
  });

  it('lists a filtered year from its first day, led by shows already running over New Year', () => {
    const year = results({ startMonth: '2027-01', endMonth: '2027-12' });
    expect(year[0].startMonth).toBe('2026-12');
    expect(year.map((event) => event.startDate)).toEqual(year.map((event) => event.startDate).sort());
  });
});
