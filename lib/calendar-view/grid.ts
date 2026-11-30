import {
    addDays,
    addMonths,
    addWeeks,
    differenceInMinutes,
    endOfMonth,
    endOfWeek,
    format,
    isSameMonth,
    maxDate,
    minDate,
    parseISO,
    startOfDay,
    startOfMonth,
    startOfWeek,
} from "./dates";
import type { CalendarProvider } from "@/lib/integrations/calendar/providers";
import type { CalendarEventDTO, CalendarEventInput, CalendarEventPatch } from "@/models/calendar-integration";

/**
 * Pure date/layout rules for the in-app calendar (/app/calendar). The React
 * views only render what these return, so everything with an edge case —
 * exclusive all-day ends, events crossing midnight, overlapping meetings,
 * the viewer's time zone — is node-tested in tests/integration.
 *
 * All Date values here are in the viewer's local zone; events arrive as ISO
 * instants (timed) or YYYY-MM-DD dates (all-day, end exclusive).
 */

export type CalendarView = "month" | "week" | "day" | "agenda";
export const CALENDAR_VIEWS: CalendarView[] = ["month", "week", "day", "agenda"];

/** Days the agenda view lists from the anchor date. */
export const AGENDA_DAYS = 30;

export type WeekStart = 0 | 1;

export type GridEvent = CalendarEventDTO & {
    provider: CalendarProvider;
    /** Unique across providers and calendars: provider/calendarId/eventId. */
    key: string;
    startDate: Date;
    /** Exclusive end. */
    endDate: Date;
};

export function calendarKey(provider: CalendarProvider, calendarId: string) {
    return `${provider}/${calendarId}`;
}

function parseEventTime(value: string) {
    // parseISO reads a bare date as LOCAL midnight (new Date("2026-11-20") would be UTC).
    return parseISO(value);
}

export function toGridEvent(event: CalendarEventDTO, provider: CalendarProvider): GridEvent {
    const startDate = parseEventTime(event.start);
    let endDate = event.end ? parseEventTime(event.end) : startDate;
    if (Number.isNaN(endDate.getTime()) || endDate < startDate) endDate = startDate;
    return {
        ...event,
        provider,
        key: `${calendarKey(provider, event.calendarId)}/${event.id}`,
        startDate,
        endDate,
    };
}

/** The date span a view shows, end exclusive. */
export function visibleRange(view: CalendarView, anchor: Date, weekStartsOn: WeekStart) {
    if (view === "month") {
        const start = startOfWeek(startOfMonth(anchor), { weekStartsOn });
        const end = addDays(startOfDay(endOfWeek(endOfMonth(anchor), { weekStartsOn })), 1);
        return { start, end };
    }
    if (view === "week") {
        const start = startOfWeek(anchor, { weekStartsOn });
        return { start, end: addDays(start, 7) };
    }
    const start = startOfDay(anchor);
    return { start, end: addDays(start, view === "day" ? 1 : AGENDA_DAYS) };
}

/** Previous/next step for the toolbar arrows. */
export function shiftAnchor(view: CalendarView, anchor: Date, direction: 1 | -1) {
    if (view === "month") return addMonths(anchor, direction);
    if (view === "week") return addWeeks(anchor, direction);
    if (view === "day") return addDays(anchor, direction);
    return addDays(anchor, direction * AGENDA_DAYS);
}

export function viewHeading(view: CalendarView, anchor: Date, weekStartsOn: WeekStart) {
    if (view === "month") return format(anchor, "MMMM yyyy");
    if (view === "day") return format(anchor, "EEEE, d MMMM yyyy");
    const { start, end } = visibleRange(view, anchor, weekStartsOn);
    const last = addDays(end, -1);
    if (isSameMonth(start, last)) return `${format(start, "d")} – ${format(last, "d MMMM yyyy")}`;
    if (start.getFullYear() === last.getFullYear()) return `${format(start, "d MMM")} – ${format(last, "d MMM yyyy")}`;
    return `${format(start, "d MMM yyyy")} – ${format(last, "d MMM yyyy")}`;
}

/** Weeks (rows of 7 days) for a month grid or the mini calendar. */
export function monthWeeks(anchor: Date, weekStartsOn: WeekStart) {
    const { start, end } = visibleRange("month", anchor, weekStartsOn);
    const weeks: Date[][] = [];
    for (let day = start; day < end; day = addDays(day, 7)) {
        weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
    }
    return weeks;
}

function overlaps(event: GridEvent, from: Date, to: Date) {
    if (event.endDate.getTime() === event.startDate.getTime()) return event.startDate >= from && event.startDate < to;
    return event.startDate < to && event.endDate > from;
}

function byStart(a: GridEvent, b: GridEvent) {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return a.startDate.getTime() - b.startDate.getTime() || b.endDate.getTime() - a.endDate.getTime() || a.title.localeCompare(b.title);
}

/** Events touching a calendar day (all-day first, then by start time). */
export function eventsOnDay(events: GridEvent[], day: Date) {
    const from = startOfDay(day);
    const to = addDays(from, 1);
    return events.filter((event) => overlaps(event, from, to)).sort(byStart);
}

export function eventsInRange(events: GridEvent[], from: Date, to: Date) {
    return events.filter((event) => overlaps(event, from, to)).sort(byStart);
}

export type PlacedEvent = {
    event: GridEvent;
    /** Percent of the day column from the top. */
    top: number;
    /** Percent of the day column. */
    height: number;
    column: number;
    columns: number;
};

const DAY_MINUTES = 24 * 60;

/**
 * Timed events for one day column of the week/day view, clipped to the day,
 * with overlapping events sharing the width side by side.
 */
export function layoutTimedEvents(events: GridEvent[], day: Date): PlacedEvent[] {
    const from = startOfDay(day);
    const to = addDays(from, 1);
    const timed = events.filter((event) => !event.allDay && overlaps(event, from, to)).sort(byStart);

    const placed: PlacedEvent[] = [];
    let cluster: { item: PlacedEvent; end: number }[] = [];
    let clusterEnd = -1;
    let columnEnds: number[] = [];

    const closeCluster = () => {
        const columns = Math.max(1, columnEnds.length);
        cluster.forEach(({ item }) => (item.columns = columns));
        cluster = [];
        columnEnds = [];
    };

    for (const event of timed) {
        const start = differenceInMinutes(maxDate([event.startDate, from]), from);
        const endRaw = differenceInMinutes(minDate([event.endDate, to]), from);
        const end = Math.max(endRaw, start);
        if (cluster.length && start >= clusterEnd) closeCluster();

        let column = columnEnds.findIndex((columnEnd) => columnEnd <= start);
        if (column === -1) {
            column = columnEnds.length;
            columnEnds.push(end);
        } else {
            columnEnds[column] = end;
        }

        const item: PlacedEvent = {
            event,
            top: (start / DAY_MINUTES) * 100,
            height: ((end - start) / DAY_MINUTES) * 100,
            column,
            columns: 1,
        };
        placed.push(item);
        cluster.push({ item, end });
        clusterEnd = Math.max(cluster.length === 1 ? end : clusterEnd, end);
    }
    if (cluster.length) closeCluster();
    return placed;
}

/** "09:00 – 09:30", "All day", or a multi-day span. */
export function formatEventTime(event: GridEvent) {
    if (event.allDay) {
        const lastDay = addDays(event.endDate, -1);
        return lastDay > event.startDate
            ? `All day · ${format(event.startDate, "d MMM")} – ${format(lastDay, "d MMM")}`
            : "All day";
    }
    const sameDay = startOfDay(event.startDate).getTime() === startOfDay(event.endDate).getTime();
    return sameDay
        ? `${format(event.startDate, "HH:mm")} – ${format(event.endDate, "HH:mm")}`
        : `${format(event.startDate, "d MMM HH:mm")} – ${format(event.endDate, "d MMM HH:mm")}`;
}

/* ------------------------------------------------------------------ */
/* Event form                                                          */
/* ------------------------------------------------------------------ */

export type EventFormValues = {
    title: string;
    allDay: boolean;
    /** yyyy-MM-dd */
    startDate: string;
    /** yyyy-MM-dd; for all-day events this is the LAST day (inclusive), as people type it. */
    endDate: string;
    /** HH:mm */
    startTime: string;
    endTime: string;
    description: string;
    location: string;
    /** Comma, semicolon or whitespace separated. */
    attendees: string;
    addMeetLink: boolean;
};

export function parseAttendees(value: string) {
    return Array.from(new Set(value.split(/[\s,;]+/).map((email) => email.trim()).filter(Boolean)));
}

/** Form → API input. Timed values become instants from the viewer's local zone. */
export function formToEventInput(form: EventFormValues, timeZone: string): CalendarEventInput {
    const base = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        location: form.location.trim() || null,
        attendees: parseAttendees(form.attendees),
        ...(form.addMeetLink ? { addMeetLink: true } : {}),
    };
    if (form.allDay) {
        const exclusiveEnd = format(addDays(parseISO(form.endDate || form.startDate), 1), "yyyy-MM-dd");
        return { ...base, start: form.startDate, end: exclusiveEnd };
    }
    return {
        ...base,
        start: new Date(`${form.startDate}T${form.startTime}`).toISOString(),
        end: new Date(`${form.endDate || form.startDate}T${form.endTime}`).toISOString(),
        timeZone,
    };
}

/** Event → form, for editing (all-day end shown inclusive). */
export function eventToForm(event: GridEvent): EventFormValues {
    const lastDay = event.allDay ? addDays(event.endDate, -1) : event.endDate;
    return {
        title: event.title === "(No title)" ? "" : event.title,
        allDay: event.allDay,
        startDate: format(event.startDate, "yyyy-MM-dd"),
        endDate: format(lastDay < event.startDate ? event.startDate : lastDay, "yyyy-MM-dd"),
        startTime: event.allDay ? "09:00" : format(event.startDate, "HH:mm"),
        endTime: event.allDay ? "10:00" : format(event.endDate, "HH:mm"),
        description: event.description ?? "",
        location: event.location ?? "",
        attendees: event.attendees.map((attendee) => attendee.email).join(", "),
        addMeetLink: false,
    };
}

/** A blank form starting at the given slot (or the next whole hour today). */
export function newEventForm(at: Date, allDay = false): EventFormValues {
    const start = new Date(at);
    if (start.getMinutes() || start.getSeconds()) start.setHours(start.getHours() + 1, 0, 0, 0);
    const end = new Date(start.getTime() + 30 * 60_000);
    return {
        title: "",
        allDay,
        startDate: format(start, "yyyy-MM-dd"),
        endDate: format(allDay ? start : end, "yyyy-MM-dd"),
        startTime: format(start, "HH:mm"),
        endTime: format(end, "HH:mm"),
        description: "",
        location: "",
        attendees: "",
        addMeetLink: false,
    };
}

/**
 * Only what changed, so editing a title does not resend the attendee list
 * (which would re-email every guest) or touch times nobody edited.
 */
export function diffEventInput(original: GridEvent, next: CalendarEventInput): CalendarEventPatch | null {
    const patch: CalendarEventPatch = {};
    if (next.title !== original.title) patch.title = next.title;
    if ((next.description ?? null) !== (original.description ?? null)) patch.description = next.description ?? null;
    if ((next.location ?? null) !== (original.location ?? null)) patch.location = next.location ?? null;

    const sameTime = (a: string, b: string) => (a.length === 10 || b.length === 10 ? a === b : Date.parse(a) === Date.parse(b));
    if (!sameTime(next.start, original.start) || !sameTime(next.end, original.end)) {
        patch.start = next.start;
        patch.end = next.end;
        if (next.timeZone) patch.timeZone = next.timeZone;
    }

    const before = original.attendees.map((a) => a.email.toLowerCase()).sort().join(",");
    const after = (next.attendees ?? []).map((a) => a.toLowerCase()).sort().join(",");
    if (before !== after) patch.attendees = next.attendees ?? [];
    if (next.addMeetLink && !original.meetingUrl) patch.addMeetLink = true;

    return Object.keys(patch).length ? patch : null;
}

/* ------------------------------------------------------------------ */
/* Display helpers                                                     */
/* ------------------------------------------------------------------ */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

/**
 * Google event descriptions are often HTML. They are shown as plain text —
 * never injected as HTML — so line breaks are kept and every tag is dropped.
 */
export function descriptionToText(value: string | null | undefined) {
    if (!value) return "";
    return value
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li|h\d)>/gi, "\n")
        .replace(/<li[^>]*>/gi, "• ")
        .replace(/<[^>]+>/g, "")
        .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name])
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

export const DEFAULT_EVENT_COLOR = "#6366f1";

/** A #rrggbb colour at the given opacity, for event chip backgrounds. */
export function tint(color: string, alpha: number) {
    const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
    if (!hex) return color;
    const n = parseInt(hex, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
