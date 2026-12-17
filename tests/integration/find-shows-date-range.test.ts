import { describe, expect, it } from 'vitest';
import { findShowEvents } from '../../lib/find-shows/catalog';
import {
  draftFromFilters,
  eventYears,
  monthYearLabel,
  resolveMonthYear,
  type MonthYearDraft,
} from '../../lib/find-shows/date-range';
import { filterFindShowEvents } from '../../lib/find-shows/search-events';
import type { FindShowEvent, FindShowFilters, FindShowsRegion } from '../../types/find-shows';

/** The page's starting state (find-shows-page.tsx initialFilters) — "Clear All Filters" returns to it. */
const noFilters: FindShowFilters = {
  query: '',
  region: 'All Regions',
  country: '',
  category: 'All Categories',
  startMonth: '',
  endMonth: '',
};

/** The rule under test, written out: the event's dates overlap [from, to]. */
const overlaps = (event: FindShowEvent, from: string, to: string) => event.endMonth >= from && event.startMonth <= to;

const withRange = (from: string, to: string, extra: Partial<FindShowFilters> = {}) =>
  filterFindShowEvents(findShowEvents, { ...noFilters, ...extra, startMonth: from, endMonth: to });

/** Filters by a Month & Year choice, the way the popover's Apply does. */
const withMonthYear = (draft: MonthYearDraft, extra: Partial<FindShowFilters> = {}) => {
  const result = resolveMonthYear(draft);
  if (!result.ok) throw new Error(result.error);
  return withRange(result.startMonth, result.endMonth, extra);
};

describe('month & year — choosing', () => {
  it('turns a month and year into that month, and All Months into the whole year', () => {
    expect(resolveMonthYear({ month: 3, year: 2027 })).toEqual({ ok: true, startMonth: '2027-03', endMonth: '2027-03' });
    expect(resolveMonthYear({ month: null, year: 2027 })).toEqual({ ok: true, startMonth: '2027-01', endMonth: '2027-12' });
  });

  it('asks for a year when only a month is chosen; All Months with no year is no filter', () => {
    expect(resolveMonthYear({ month: 3, year: null })).toEqual({ ok: false, error: 'Choose a year for this month.' });
    expect(resolveMonthYear({ month: null, year: null })).toEqual({ ok: true, startMonth: '', endMonth: '' });
  });

  it('labels the pill with the applied choice', () => {
    expect(monthYearLabel('', '')).toBe('Month & Year');
    expect(monthYearLabel('2027-03', '2027-03')).toBe('March 2027');
    expect(monthYearLabel('2027-01', '2027-12')).toBe('2027');
    // A link shared while the filter was a From/To range still says what it filters.
    expect(monthYearLabel('2026-11', '2027-03')).toBe('Nov 2026 – Mar 2027');
  });

  it('re-opens on the applied choice', () => {
    for (const draft of [{ month: 3, year: 2027 }, { month: null, year: 2027 }, { month: null, year: null }]) {
      const result = resolveMonthYear(draft);
      expect(result.ok && draftFromFilters(result.startMonth, result.endMonth)).toEqual(draft);
    }
    expect(draftFromFilters('2026-11', '2027-03')).toEqual({ month: null, year: null });
  });

  it('offers the years the catalog’s events run in', () => {
    const years = eventYears(findShowEvents);
    expect(years).toEqual([...years].sort((a, b) => a - b));
    for (const event of findShowEvents) {
      expect(years).toContain(Number(event.startMonth.slice(0, 4)));
      expect(years).toContain(Number(event.endMonth.slice(0, 4)));
    }
  });
});

describe('month & year — filtering the catalog', () => {
  it('March 2027 keeps exactly the events running in March 2027, including ones that overlap it', () => {
    const result = withMonthYear({ month: 3, year: 2027 });
    expect(result).toEqual(
      findShowEvents.filter((event) => event.startDate <= '2027-03-31' && event.endDate >= '2027-03-01')
    );
    expect(result.some((event) => event.startMonth === '2027-02')).toBe(true);
    expect(result.some((event) => event.endMonth === '2027-04')).toBe(true);
  });

  it('All Months of a year keeps exactly the events running in that year', () => {
    for (const year of eventYears(findShowEvents)) {
      expect(withMonthYear({ month: null, year })).toEqual(
        findShowEvents.filter((event) => event.startDate <= `${year}-12-31` && event.endDate >= `${year}-01-01`)
      );
    }
    // A show running over New Year belongs to both years.
    const newYear = findShowEvents.find((event) => event.startMonth === '2026-12' && event.endMonth === '2027-01');
    expect(newYear).toBeDefined();
    expect(withMonthYear({ month: null, year: 2026 })).toContain(newYear);
    expect(withMonthYear({ month: null, year: 2027 })).toContain(newYear);
  });

  it('combines with region, country, category and search', () => {
    const target = withMonthYear({ month: 3, year: 2027 }, { region: 'Europe', country: 'Germany' })[0];
    const others: Partial<FindShowFilters> = {
      region: 'Europe',
      country: 'Germany',
      category: target.categories[0],
      query: target.name,
    };
    const result = withMonthYear({ month: 3, year: 2027 }, others);
    expect(result).toContain(target);
    expect(result).toEqual(
      filterFindShowEvents(findShowEvents, { ...noFilters, ...others }).filter((event) =>
        overlaps(event, '2027-03', '2027-03')
      )
    );
  });

  it('shows every event when no range is chosen', () => {
    expect(filterFindShowEvents(findShowEvents, noFilters)).toHaveLength(findShowEvents.length);
  });

  it('January 2027 → March 2027 keeps exactly the events in January, February and March 2027', () => {
    const result = withRange('2027-01', '2027-03');
    expect(result.length).toBeGreaterThan(0);
    expect(result).toEqual(findShowEvents.filter((event) => overlaps(event, '2027-01', '2027-03')));
    const months = new Set(result.flatMap((event) => [event.startMonth, event.endMonth]));
    for (const month of ['2027-01', '2027-02', '2027-03']) expect(months.has(month)).toBe(true);
  });

  it('August 2026 → December 2026 keeps exactly the events in those months', () => {
    const result = withRange('2026-08', '2026-12');
    expect(result.length).toBeGreaterThan(0);
    expect(result).toEqual(findShowEvents.filter((event) => overlaps(event, '2026-08', '2026-12')));
  });

  it('the same From and To month keeps only that month’s events', () => {
    const result = withRange('2027-05', '2027-05');
    expect(result.length).toBeGreaterThan(0);
    for (const event of result) expect(overlaps(event, '2027-05', '2027-05')).toBe(true);
    expect(result).toEqual(findShowEvents.filter((event) => overlaps(event, '2027-05', '2027-05')));
  });

  it('includes a show that starts in the month before and runs into the range', () => {
    const spanning = findShowEvents.find((event) => event.startMonth === '2026-08' && event.endMonth === '2026-09');
    expect(spanning).toBeDefined();
    expect(withRange('2026-09', '2026-09')).toContain(spanning);
    expect(withRange('2026-10', '2026-12')).not.toContain(spanning);
  });

  it('combines with every region, and with region + category', () => {
    const regions: FindShowsRegion[] = ['Europe', 'Asia-Pacific', 'Americas', 'Africa & Middle East'];
    for (const region of regions) {
      const result = withRange('2027-01', '2027-03', { region });
      expect(result.length, region).toBeGreaterThan(0);
      expect(result).toEqual(
        findShowEvents.filter((event) => event.region === region && overlaps(event, '2027-01', '2027-03'))
      );
    }

    const category = findShowEvents.find((event) => event.region === 'Europe')!.categories[0];
    const combined = withRange('2026-08', '2027-08', { region: 'Europe', category });
    expect(combined.length).toBeGreaterThan(0);
    for (const event of combined) {
      expect(event.region).toBe('Europe');
      expect(event.categories).toContain(category);
    }
    // Each filter only narrows.
    expect(combined.length).toBeLessThanOrEqual(withRange('2026-08', '2027-08', { region: 'Europe' }).length);
  });

  it('Clear removes only the month and year, keeping region and category', () => {
    const others: Partial<FindShowFilters> = { region: 'Europe', category: 'Medical' };
    const cleared = filterFindShowEvents(findShowEvents, { ...noFilters, ...others, startMonth: '', endMonth: '' });
    expect(cleared).toEqual(filterFindShowEvents(findShowEvents, { ...noFilters, ...others }));
    expect(cleared.length).toBeGreaterThan(withRange('2027-01', '2027-01', others).length);
  });

  it('Clear All Filters (back to the starting state) also clears the month and year', () => {
    expect(noFilters.startMonth).toBe('');
    expect(noFilters.endMonth).toBe('');
    expect(filterFindShowEvents(findShowEvents, noFilters)).toHaveLength(findShowEvents.length);
  });
});
