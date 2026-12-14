import { describe, expect, it } from "vitest";
import { withCountryHolidays } from "@/lib/calendar-view/country-holidays";

describe("country holiday calendars", () => {
    it("offers requested countries as read-only, opt-in calendars", () => {
        const calendars = withCountryHolidays([]);
        for (const country of ["United States", "United Kingdom", "China", "Australia"]) {
            expect(calendars.some((c) => c.name === `Holidays in ${country}`)).toBe(true);
        }
        expect(calendars.every((c) => !c.canEdit && !c.primary && c.suggestedHoliday)).toBe(true);
        expect(new Set(calendars.map((c) => c.id)).size).toBe(calendars.length);
    });

    it("keeps subscribed holiday calendars without adding duplicate country variants", () => {
        const india = { id: "en.indian.official#holiday@group.v.calendar.google.com", name: "Holidays in India", primary: false, canEdit: false, timeZone: "Asia/Kolkata", color: "#ff8800" };
        const calendars = withCountryHolidays([india]);
        expect(calendars.filter((c) => c.name === india.name)).toEqual([india]);
        expect(calendars[0]).toBe(india);
        expect(calendars[0].suggestedHoliday).toBeUndefined();
    });
});
