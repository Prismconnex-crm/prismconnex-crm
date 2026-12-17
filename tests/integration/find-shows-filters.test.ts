import { describe, expect, it } from 'vitest';
import seed from '../../data/find-shows-seed.json';
import { countryStatsByRegion, findShowEvents, findShowsRegions } from '../../lib/find-shows/catalog';
import { COUNTRIES_BY_ISO } from '../../lib/find-shows/country-resolution';
import { eventYears } from '../../lib/find-shows/date-range';
import { activeFilters, countByLocation, withRegion } from '../../lib/find-shows/filter-state';
import { toPublicFindShowEvents } from '../../lib/find-shows/public-events';
import { DEFAULT_FILTERS } from '../../lib/find-shows/results-state';
import { searchFindShowEvents } from '../../lib/find-shows/search-events';
import { sortLatestYearFirst } from '../../lib/find-shows/sort-events';
import type { FindShowEvent, FindShowFilters } from '../../types/find-shows';

const events = toPublicFindShowEvents(findShowEvents);
const january = { startMonth: '2027-01', endMonth: '2027-01' };

const results = (filters: Partial<FindShowFilters>) => {
  const all = { ...DEFAULT_FILTERS, ...filters };
  return sortLatestYearFirst(searchFindShowEvents(events, all), all.startMonth);
};
const slugs = (list: FindShowEvent[]) => list.map((event) => event.slug).sort();
const bySlugPart = (part: string) => events.filter((event) => event.slug.includes(part));

/** The same question asked directly of the events, with plain comparisons. */
const expected = (test: (event: FindShowEvent) => boolean) => slugs(events.filter(test));
const inJanuary = (event: FindShowEvent) => event.startDate <= '2027-01-31' && event.endDate >= '2027-01-01';

describe('Find Shows filters — AND across every filter', () => {
  it('each filter alone', () => {
    expect(slugs(results(january))).toEqual(expected(inJanuary));
    expect(slugs(results({ region: 'Americas' }))).toEqual(expected((e) => e.region === 'Americas'));
    expect(slugs(results({ country: 'Germany' }))).toEqual(expected((e) => e.country === 'Germany'));
    expect(slugs(results({ category: 'Food' }))).toEqual(expected((e) => e.categories.includes('Food')));
    expect(slugs(results({ query: 'dubai' }))).toEqual(
      expected((e) => [e.name, e.city, e.venue, e.organizer].some((v) => /(^|[^a-z0-9])dubai/i.test(v)) || /dubai/i.test(e.name))
    );
  });

  it('January 2027 + Americas, + Technology, + United States, + a keyword: each narrows the one before', () => {
    const steps: [Partial<FindShowFilters>, (e: FindShowEvent) => boolean][] = [
      [{ ...january, region: 'Americas' }, (e) => e.region === 'Americas'],
      [{ category: 'Technology' }, (e) => e.categories.includes('Technology')],
      [{ country: 'United States' }, (e) => e.country === 'United States'],
      [{ query: '  SCIENCE   technology ' }, (e) => /science/i.test(e.name)],
    ];
    let filters: Partial<FindShowFilters> = {};
    const tests = [inJanuary];
    let previous = Infinity;
    for (const [added, test] of steps) {
      filters = { ...filters, ...added };
      tests.push(test);
      const found = slugs(results(filters));
      expect(found.length).toBeGreaterThan(0);
      expect(found.length).toBeLessThanOrEqual(previous);
      expect(found).toEqual(expected((e) => tests.every((passes) => passes(e))));
      previous = found.length;
    }
  });

  it('a combination nothing satisfies is empty', () => {
    expect(results({ ...january, region: 'Europe', country: 'United States' })).toEqual([]);
    expect(results({ ...january, query: 'zzzzqqq' })).toEqual([]);
  });

  it('search ignores case and extra spaces, and never matches a description alone', () => {
    expect(results({ query: '  Las    VEGAS ' })).toEqual(results({ query: 'las vegas' }));
    for (const event of results({ query: 'technology' })) {
      expect([event.name, event.city, event.venue, event.organizer, ...event.categories].join(' ')).toMatch(/technolog/i);
    }
  });
});

describe('Find Shows filters — changing one keeps the others', () => {
  const all: FindShowFilters = {
    ...january, query: 'expo', region: 'Americas', country: 'United States', category: 'Technology',
  };

  it('a region change keeps a country inside it and drops only one outside it', () => {
    expect(withRegion(all, 'Americas')).toEqual(all);
    expect(withRegion(all, 'All Regions')).toEqual({ ...all, region: 'All Regions' });
    expect(withRegion(all, 'Europe')).toEqual({ ...all, region: 'Europe', country: '' });
  });

  it('every active filter is listed and clears on its own', () => {
    expect(activeFilters(DEFAULT_FILTERS)).toEqual([]);
    const active = activeFilters(all);
    expect(active.map((filter) => filter.id)).toEqual(['query', 'month', 'region', 'country', 'category']);
    for (const filter of active) {
      expect(activeFilters(filter.cleared).map(({ id }) => id)).toEqual(
        active.map(({ id }) => id).filter((id) => id !== filter.id)
      );
    }
  });
});

describe('Find Shows filters — mappings checked against the raw data', () => {
  it('every event keeps the country its listing names, in that country’s region', () => {
    const regionOf = new Map(Object.values(COUNTRIES_BY_ISO).map((country) => [country.name, country.region]));
    for (const event of events) {
      if (event.country !== 'Unknown') expect(event.region, event.slug).toBe(regionOf.get(event.country));
    }
    const listed = (seed as { city: string }[]).filter((record) => /\(Germany\)\s*$/.test(record.city)).length;
    expect(listed).toBeGreaterThan(0);
    expect(events.filter((event) => /\(Germany\)\s*$/.test(event.seedCity ?? '') && event.country === 'Germany')).toHaveLength(listed);
  });

  it('every menu count equals what selecting it shows', () => {
    const filters = { ...DEFAULT_FILTERS, ...january, category: 'Technology' as const };
    const counts = countByLocation(events, filters);
    for (const region of findShowsRegions) {
      if (region === 'All Regions') continue;
      expect(counts[region]?.total ?? 0).toBe(results({ ...filters, region }).length);
      for (const { country } of countryStatsByRegion[region]) {
        expect(counts[region]?.countries[country] ?? 0).toBe(results({ ...filters, region, country }).length);
      }
    }
  });

  it('files every event under the month its listing names, postponed ones included', () => {
    for (const event of events) {
      const [, month, year] = event.dates.match(/^(\d\d)\/\d\d\/(\d{4})$/) ?? [];
      if (month) expect(event.startMonth).toBe(`${year}-${month}`);
      else expect(event.startMonth.slice(0, 4)).toBe(event.dates.match(/\d{4}/)?.[0]);
    }
    const postponed = events.filter((event) => /postponed/.test(event.dates));
    expect(postponed.length).toBeGreaterThan(0);
    for (const event of postponed) expect(results(january)).not.toContain(event);
    expect(eventYears(events)).toEqual([2026, 2027]);
  });

  it('a passing mention of electronics is not Technology; "Technology" in the name is', () => {
    for (const part of ['raleigh-bass', 'toronto-international-boat-show', 'salon-de-l-agriculture', 'rose-festival', 'vapexpo']) {
      const found = bySlugPart(part);
      expect(found.length, part).toBeGreaterThan(0);
      for (const event of found) expect(event.categories, event.slug).not.toContain('Technology');
    }
    for (const part of ['international-ces-las-vegas', 'semicon-west', 'electronica-munich', 'nepcon']) {
      const found = bySlugPart(part);
      expect(found.length, part).toBeGreaterThan(0);
      for (const event of found) expect(event.categories, event.slug).toContain('Technology');
    }
    for (const event of events) if (/\btechnology\b/i.test(event.name)) expect(event.categories).toContain('Technology');
  });

  it('leaves the shared catalog, and so the CRM, untouched', () => {
    const before = JSON.stringify(findShowEvents.slice(0, 2000));
    toPublicFindShowEvents(findShowEvents);
    expect(JSON.stringify(findShowEvents.slice(0, 2000))).toBe(before);
    expect(events.map((event) => event.slug)).toEqual(findShowEvents.map((event) => event.slug));
  });
});
