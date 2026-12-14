import type { CalendarSummaryDTO } from "@/models/calendar-integration";

// Google's public holiday calendars; events are read through the existing
// Google connection, without subscribing or writing to the user's account.
const COUNTRIES = [
    ["usa", "United States", "#2563eb"],
    ["uk", "United Kingdom", "#7c3aed"],
    ["china", "China", "#dc2626"],
    ["australian", "Australia", "#059669"],
    ["canadian", "Canada", "#e11d48"],
    ["japanese", "Japan", "#db2777"],
    ["german", "Germany", "#d97706"],
    ["french", "France", "#4f46e5"],
    ["brazilian", "Brazil", "#65a30d"],
    ["singapore", "Singapore", "#0891b2"],
    ["indian", "India", "#ea580c"],
    ["new_zealand", "New Zealand", "#0d9488"],
] as const;

export type HolidayCalendarSummary = CalendarSummaryDTO & { suggestedHoliday?: boolean };

export function withCountryHolidays(calendars: CalendarSummaryDTO[]): HolidayCalendarSummary[] {
    const additions = COUNTRIES.filter(([slug]) => !calendars.some((calendar) => {
        // Locale and public-holidays-only variants already represent this country.
        const country = calendar.id.split("#holiday@group.v.calendar.google.com");
        return country.length === 2 && country[0].split(".")[1] === slug;
    })).map(([slug, name, color]) => ({
        id: `en.${slug}#holiday@group.v.calendar.google.com`,
        name: `Holidays in ${name}`,
        primary: false,
        canEdit: false,
        timeZone: null,
        color,
        suggestedHoliday: true,
    }));
    return [...calendars, ...additions];
}
