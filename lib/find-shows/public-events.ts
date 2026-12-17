import { classifyFindShowEvent } from '@/lib/find-shows/categories';
import { MONTH_NAMES, parseMonthKey, toMonthKey } from '@/lib/find-shows/date-range';
import type { FindShowEvent } from '@/types/find-shows';

/**
 * The catalog as the public Find Shows page filters it.
 *
 * The catalog (lib/find-shows/catalog.ts) is shared with the signed-in CRM, so
 * the two corrections the public filters need are made here, on copies, and the
 * CRM keeps the events exactly as they were:
 *
 *  - dates: a listing such as "Aug. 2026 postponed !" has no parseable date and
 *    the catalog files it under 1 January of next year. Here it is filed under
 *    the month it names, which is also the date its card shows;
 *  - categories: the source has no industry field, so categories are derived
 *    from the name and description. A passing mention of electronics ("boats,
 *    engines, electronics", "electronic music") must not make a show a
 *    Technology one, and a show with "Technology" in its name is one.
 */

/** "August 2026" → "2026-08"; '' when it is not a month and year. */
function monthKeyFromLabel(label: string | undefined) {
  const match = label?.trim().match(/^([A-Za-z]+) (\d{4})$/);
  const month = match ? MONTH_NAMES.findIndex((name) => name.toLowerCase() === match[1].toLowerCase()) + 1 : 0;
  return match && month ? toMonthKey(Number(match[2]), month) : '';
}

function correctDates(event: FindShowEvent): Partial<FindShowEvent> | null {
  const listedMonth = monthKeyFromLabel(event.monthYear);
  const listed = parseMonthKey(listedMonth);
  if (!listed || listedMonth === event.startMonth) return null;
  const lastDay = new Date(Date.UTC(listed.year, listed.month, 0)).getUTCDate();
  return {
    startDate: `${listedMonth}-01`,
    endDate: `${listedMonth}-${lastDay}`,
    startMonth: listedMonth,
    endMonth: listedMonth,
  };
}

/** Phrases with "electronic" in them that say nothing about an electronics industry. */
const NON_INDUSTRY_ELECTRONICS =
  /\belectronic (?:music|cigarettes?|sports?|surveillance)\b|\b(?:marine|naval) electronics\b|\b(?:pop|rock|rap|jazz) and electronic\b/gi;

/** Shows where electronics are one item in a list of things on sale: boats, fishing, farming, festivals. */
const LEISURE_OR_FARM_SHOW =
  /\b(?:(?:power|sail)?boats?|yachts?|fishing|p[eê]che|agricultur\w*|festival|musicales)(?![\wà-ÿ])/i;
const ANY_ELECTRONICS = /\belectronics?\b/gi;

const TECHNOLOGY_IN_NAME = /\btechnolog(?:y|ies)\b/i;

function correctCategories(event: FindShowEvent): Partial<FindShowEvent> | null {
  let categories = event.categories;

  if (categories.includes('Electronics')) {
    let description = event.description.replace(NON_INDUSTRY_ELECTRONICS, ' ');
    if (LEISURE_OR_FARM_SHOW.test(event.name)) description = description.replace(ANY_ELECTRONICS, ' ');
    if (description !== event.description) categories = classifyFindShowEvent(event.name, description);
  }

  if (TECHNOLOGY_IN_NAME.test(event.name) && !categories.includes('Technology')) {
    categories = [...categories.filter((category) => category !== 'General'), 'Technology'];
  }

  return categories === event.categories ? null : { categories, primaryCategory: categories[0] };
}

/** Public copies of the catalog's events, in the same order; an event needing no correction is passed through as is. */
export function toPublicFindShowEvents(events: readonly FindShowEvent[]): FindShowEvent[] {
  return events.map((event) => {
    const corrections = { ...correctDates(event), ...correctCategories(event) };
    return Object.keys(corrections).length ? { ...event, ...corrections } : event;
  });
}
