/**
 * The Month & Year filter of the Find Shows filter bar. The choice is kept in
 * the `FindShowFilters.startMonth` / `endMonth` fields as "YYYY-MM" keys: March
 * 2027 is "2027-03" → "2027-03", and All Months of 2027 is "2027-01" →
 * "2027-12". search-events.ts keeps any event whose dates overlap that span.
 */

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** "2027-01" from year 2027 and month 1 (January). */
export function toMonthKey(year: number, month: number) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Year and month (1-12) of a "YYYY-MM" key; null for an empty or malformed key. */
export function parseMonthKey(key: string): { year: number; month: number } | null {
  const match = key.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  return match ? { year: Number(match[1]), month: Number(match[2]) } : null;
}

/** "Jan 2027" for "2027-01". */
function shortLabel(key: string) {
  const parsed = parseMonthKey(key);
  return parsed ? `${MONTH_NAMES[parsed.month - 1].slice(0, 3)} ${parsed.year}` : '';
}

/**
 * The filter pill's label: "Month & Year", "March 2027", or "2027" for a whole
 * year. Any other span can only come from a link shared while the filter was a
 * From/To range; it still applies, so it is spelled out rather than hidden.
 */
export function monthYearLabel(startMonth: string, endMonth: string) {
  const start = parseMonthKey(startMonth);
  const end = parseMonthKey(endMonth);
  if (!start || !end) return 'Month & Year';
  if (startMonth === endMonth) return `${MONTH_NAMES[start.month - 1]} ${start.year}`;
  if (isWholeYear(start, end)) return String(start.year);
  return `${shortLabel(startMonth)} – ${shortLabel(endMonth)}`;
}

function isWholeYear(start: { year: number; month: number }, end: { year: number; month: number }) {
  return start.year === end.year && start.month === 1 && end.month === 12;
}

/** The popover's two fields: month null is "All Months", year null is not chosen yet. */
export type MonthYearDraft = { month: number | null; year: number | null };

export type MonthYearResult =
  | { ok: true; startMonth: string; endMonth: string }
  | { ok: false; error: string };

/** The span a draft filters by. All Months with no year is no filter; a month needs a year. */
export function resolveMonthYear({ month, year }: MonthYearDraft): MonthYearResult {
  if (!year) {
    return month ? { ok: false, error: 'Choose a year for this month.' } : { ok: true, startMonth: '', endMonth: '' };
  }
  return { ok: true, startMonth: toMonthKey(year, month ?? 1), endMonth: toMonthKey(year, month ?? 12) };
}

/** The popover's starting fields for the filter currently applied. */
export function draftFromFilters(startMonth: string, endMonth: string): MonthYearDraft {
  const start = parseMonthKey(startMonth);
  const end = parseMonthKey(endMonth);
  if (start && end) {
    if (startMonth === endMonth) return { month: start.month, year: start.year };
    if (isWholeYear(start, end)) return { month: null, year: start.year };
  }
  return { month: null, year: null };
}

/** Every year an event in the catalog starts or ends in, ascending. */
export function eventYears(events: ReadonlyArray<{ startMonth: string; endMonth: string }>) {
  const years = new Set<number>();
  for (const event of events) {
    for (const key of [event.startMonth, event.endMonth]) {
      const parsed = parseMonthKey(key);
      if (parsed) years.add(parsed.year);
    }
  }
  return Array.from(years).sort((a, b) => a - b);
}
