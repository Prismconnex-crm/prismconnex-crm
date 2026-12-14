/**
 * The handful of local-time date operations the calendar needs, with no
 * dependency. Every function works in the viewer's local zone and returns a
 * new Date. Day arithmetic uses setDate, so it stays on local midnight across
 * daylight-saving changes (a "day" can be 23 or 25 hours).
 */

export type WeekStartsOn = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export function startOfDay(date: Date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
}

export function addDays(date: Date, amount: number) {
    const d = new Date(date);
    d.setDate(d.getDate() + amount);
    return d;
}

export const addWeeks = (date: Date, amount: number) => addDays(date, amount * 7);

/** Clamps to the last day of the target month (31 Jan + 1 month → 28/29 Feb). */
export function addMonths(date: Date, amount: number) {
    const d = new Date(date);
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + amount);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, lastDay));
    return d;
}

export function startOfMonth(date: Date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function endOfMonth(date: Date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}

export function startOfWeek(date: Date, { weekStartsOn }: { weekStartsOn: WeekStartsOn }) {
    const d = startOfDay(date);
    return addDays(d, -((d.getDay() - weekStartsOn + 7) % 7));
}

export function endOfWeek(date: Date, options: { weekStartsOn: WeekStartsOn }) {
    return addDays(startOfWeek(date, options), 6);
}

export const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export const isSameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();

export const isToday = (date: Date) => isSameDay(date, new Date());

export const differenceInMinutes = (later: Date, earlier: Date) => Math.round((later.getTime() - earlier.getTime()) / 60_000);

export const maxDate = (dates: Date[]) => new Date(Math.max(...dates.map((d) => d.getTime())));
export const minDate = (dates: Date[]) => new Date(Math.min(...dates.map((d) => d.getTime())));

/**
 * ISO 8601 → Date. A bare YYYY-MM-DD is LOCAL midnight (new Date("2026-11-20")
 * would be UTC midnight, which is the previous evening west of Greenwich).
 */
export function parseISO(value: string) {
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (dateOnly) return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    return new Date(value);
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

const nameCache = new Map<string, Intl.DateTimeFormat>();
function name(date: Date, options: Intl.DateTimeFormatOptions) {
    const key = JSON.stringify(options);
    let formatter = nameCache.get(key);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-GB", options);
        nameCache.set(key, formatter);
    }
    return formatter.format(date);
}

/**
 * Subset of the familiar date-fns tokens:
 * yyyy MMMM MMM MM d dd EEEEE EEEE EEE HH mm. Anything else is copied as-is.
 */
export function format(date: Date, pattern: string) {
    return pattern.replace(/yyyy|MMMM|MMM|MM|dd|d|EEEEE|EEEE|EEE|HH|mm/g, (token) => {
        switch (token) {
            case "yyyy":
                return String(date.getFullYear());
            case "MMMM":
                return name(date, { month: "long" });
            case "MMM":
                return name(date, { month: "short" });
            case "MM":
                return pad(date.getMonth() + 1);
            case "dd":
                return pad(date.getDate());
            case "d":
                return String(date.getDate());
            case "EEEEE":
                return name(date, { weekday: "narrow" });
            case "EEEE":
                return name(date, { weekday: "long" });
            case "EEE":
                return name(date, { weekday: "short" });
            case "HH":
                return pad(date.getHours());
            default:
                return pad(date.getMinutes());
        }
    });
}

/** "2 minutes ago", "in 3 hours" — for sync status. */
export function formatDistanceToNow(date: Date) {
    const seconds = Math.round((date.getTime() - Date.now()) / 1000);
    const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    const abs = Math.abs(seconds);
    if (abs < 45) return "just now";
    if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
    if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), "hour");
    return rtf.format(Math.round(seconds / 86_400), "day");
}
