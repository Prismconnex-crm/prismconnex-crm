import { countryStatsByRegion } from '@/lib/find-shows/catalog';
import { monthYearLabel } from '@/lib/find-shows/date-range';
import { DEFAULT_FILTERS } from '@/lib/find-shows/results-state';
import { filterFindShowEvents } from '@/lib/find-shows/search-events';
import type { FindShowEvent, FindShowFilters, FindShowsRegion } from '@/types/find-shows';

/**
 * Changes the region and nothing else. The country stays unless it lies outside
 * the new region, where the pair could never match an event.
 */
export function withRegion(filters: FindShowFilters, region: FindShowsRegion): FindShowFilters {
  const keepsCountry =
    region === 'All Regions' || countryStatsByRegion[region].some((stat) => stat.country === filters.country);
  return { ...filters, region, country: keepsCountry ? filters.country : '' };
}

export type ActiveFilter = {
  id: 'query' | 'region' | 'country' | 'category' | 'month';
  label: string;
  /** The filters without this one; every other filter is untouched. */
  cleared: FindShowFilters;
};

/** Every filter narrowing the results, each with what clearing it alone leaves. */
export function activeFilters(filters: FindShowFilters): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  const add = (id: ActiveFilter['id'], label: string, reset: Partial<FindShowFilters>) =>
    active.push({ id, label, cleared: { ...filters, ...reset } });

  const query = filters.query.trim().replace(/\s+/g, ' ');
  if (query) add('query', `“${query}”`, { query: '' });
  if (filters.startMonth || filters.endMonth) {
    add('month', monthYearLabel(filters.startMonth, filters.endMonth), { startMonth: '', endMonth: '' });
  }
  if (filters.region !== DEFAULT_FILTERS.region) add('region', filters.region, { region: DEFAULT_FILTERS.region });
  if (filters.country) add('country', filters.country, { country: '' });
  if (filters.category !== DEFAULT_FILTERS.category) {
    add('category', filters.category, { category: DEFAULT_FILTERS.category });
  }
  return active;
}

/** Matching events per region, then per country within it. */
export type LocationCounts = Record<string, { total: number; countries: Record<string, number> }>;

/**
 * How many events each region and country would show under the other active
 * filters — the numbers in the region menus, so a count there always equals
 * what selecting it displays.
 */
export function countByLocation(events: FindShowEvent[], filters: FindShowFilters): LocationCounts {
  const counts: LocationCounts = {};
  for (const event of filterFindShowEvents(events, { ...filters, region: 'All Regions', country: '' })) {
    const region = (counts[event.region] ??= { total: 0, countries: {} });
    region.total += 1;
    region.countries[event.country] = (region.countries[event.country] ?? 0) + 1;
  }
  return counts;
}
