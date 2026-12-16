import type { FindShowEvent } from '@/types/find-shows';

/**
 * The public Find Shows order: latest year first, and January to December
 * within each year. The years come from the events themselves. Events starting
 * on the same day keep the order they arrive in, so a search's relevance
 * ranking still decides between them.
 *
 * `fromMonth` is the Month & Year filter's first month ("YYYY-MM", or ''). A
 * show already running when the filtered period opens counts as part of that
 * period: with 2027 chosen, one running 30 Dec 2026 - 3 Jan 2027 leads the 2027
 * list instead of trailing it as a lone 2026 event.
 *
 * Returns a new array; the shared catalog keeps its own order for the CRM.
 */
export function sortLatestYearFirst(events: readonly FindShowEvent[], fromMonth = ''): FindShowEvent[] {
  const yearOf = (event: FindShowEvent) =>
    (event.startMonth < fromMonth ? fromMonth : event.startMonth).slice(0, 4);

  return events
    .map((event) => ({ event, year: yearOf(event), date: event.startDate }))
    .sort((left, right) => {
      if (left.year !== right.year) return left.year > right.year ? -1 : 1;
      if (left.date !== right.date) return left.date < right.date ? -1 : 1;
      return 0;
    })
    .map((entry) => entry.event);
}
