import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * In-app calendar (/app/calendar): the extra Google fields the grid needs,
 * Meet-link creation, the multi-calendar sync endpoint's service, and the pure
 * grid helpers the React views are built on. No provider or database is
 * touched — fetch and the repository are mocked.
 */

const repo = vi.hoisted(() => ({
    find: vi.fn(),
    update: vi.fn(),
    listForUser: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    assertReady: vi.fn(),
}));

vi.mock("@/repositories/integration-connection.repository", () => ({
    IntegrationConnectionRepository: repo,
}));
vi.mock("@/lib/audit/audit.service", () => ({
    AuditService: { log: vi.fn().mockResolvedValue(undefined) },
}));

const KEY = "k".repeat(40);
const TENANT = { userId: "user-1", email: "a@b.com", workspaceId: "ws-1", role: "ADMIN" } as never;

function json(status: number, body: unknown) {
    return new Response(status === 204 ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

const fetchMock = vi.fn();

beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("GOOGLE_CLIENT_ID", "gid");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "gsecret");
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", KEY);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fetchMock.mockReset();
    Object.values(repo).forEach((fn) => fn.mockReset());
});

async function validRow() {
    const { encryptSecret } = await import("@/lib/integrations/token-crypto");
    return {
        id: "conn-1",
        provider: "google",
        scopes: "https://www.googleapis.com/auth/calendar.events",
        accessTokenEnc: encryptSecret("access-1", KEY),
        refreshTokenEnc: encryptSecret("refresh-1", KEY),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        status: "connected",
    };
}

describe("Google event mapping for the calendar grid", () => {
    it("carries event colour, recurrence and time zone", async () => {
        const { listEvents } = await import("@/lib/integrations/calendar/api");
        fetchMock.mockResolvedValueOnce(
            json(200, {
                items: [
                    {
                        id: "e1_20261120",
                        recurringEventId: "e1",
                        colorId: "11",
                        summary: "Standup",
                        start: { dateTime: "2026-11-20T09:00:00+05:30", timeZone: "Asia/Kolkata" },
                        end: { dateTime: "2026-11-20T09:15:00+05:30", timeZone: "Asia/Kolkata" },
                    },
                    { id: "e2", summary: "Plain", start: { date: "2026-11-21" }, end: { date: "2026-11-22" } },
                ],
            })
        );
        const events = await listEvents("google", "tok", {
            calendarId: "primary",
            from: "2026-11-01T00:00:00.000Z",
            to: "2026-12-01T00:00:00.000Z",
            limit: 50,
        });
        expect(events[0]).toMatchObject({ color: "#dc2127", recurringEventId: "e1", timeZone: "Asia/Kolkata" });
        expect(events[1]).toMatchObject({ color: null, recurringEventId: null, timeZone: null, allDay: true });
    });

    it("follows nextPageToken until the limit is reached", async () => {
        const { listEvents } = await import("@/lib/integrations/calendar/api");
        const ev = (id: string) => ({ id, start: { date: "2026-11-21" }, end: { date: "2026-11-22" } });
        fetchMock
            .mockResolvedValueOnce(json(200, { items: [ev("a"), ev("b")], nextPageToken: "p2" }))
            .mockResolvedValueOnce(json(200, { items: [ev("c"), ev("d")], nextPageToken: "p3" }));
        const events = await listEvents("google", "tok", {
            calendarId: "primary",
            from: "2026-11-01T00:00:00.000Z",
            to: "2026-12-01T00:00:00.000Z",
            limit: 3,
        });
        expect(events.map((e) => e.id)).toEqual(["a", "b", "c"]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get("pageToken")).toBe("p2");
    });

    it("requests a Google Meet link and invites attendees only when asked", async () => {
        const { createEvent } = await import("@/lib/integrations/calendar/api");
        fetchMock.mockImplementation(async () =>
            json(200, { id: "n1", start: { date: "2026-11-21" }, end: { date: "2026-11-22" }, hangoutLink: "https://meet.google.com/x" })
        );

        const withMeet = await createEvent("google", "tok", "primary", {
            title: "Call",
            start: "2026-11-21",
            end: "2026-11-22",
            attendees: ["c@d.com"],
            addMeetLink: true,
        });
        const [url, init] = fetchMock.mock.calls[0];
        const sent = JSON.parse(init.body);
        expect(new URL(url).searchParams.get("conferenceDataVersion")).toBe("1");
        expect(new URL(url).searchParams.get("sendUpdates")).toBe("all");
        expect(sent.conferenceData.createRequest.conferenceSolutionKey).toEqual({ type: "hangoutsMeet" });
        expect(sent.conferenceData.createRequest.requestId).toMatch(/\S{8,}/);
        expect(withMeet.meetingUrl).toBe("https://meet.google.com/x");

        await createEvent("google", "tok", "primary", { title: "Solo", start: "2026-11-21", end: "2026-11-22" });
        const [plainUrl, plainInit] = fetchMock.mock.calls[1];
        expect(new URL(plainUrl).searchParams.get("conferenceDataVersion")).toBeNull();
        expect(new URL(plainUrl).searchParams.get("sendUpdates")).toBeNull();
        expect(JSON.parse(plainInit.body).conferenceData).toBeUndefined();
    });
});

describe("sync query validation", () => {
    it("splits calendar ids, removes duplicates and caps the count", async () => {
        const { CalendarSyncQuerySchema } = await import("@/models/calendar-integration");
        const ok = CalendarSyncQuerySchema.parse({
            calendarIds: "primary,team@group.calendar.google.com,primary",
            from: "2026-11-01T00:00:00Z",
            to: "2026-12-01T00:00:00Z",
        });
        expect(ok.calendarIds).toEqual(["primary", "team@group.calendar.google.com"]);
        const many = Array.from({ length: 26 }, (_, i) => `c${i}`).join(",");
        expect(() => CalendarSyncQuerySchema.parse({ calendarIds: many, from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" })).toThrow();
        expect(() => CalendarSyncQuerySchema.parse({ calendarIds: "", from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" })).toThrow();
    });
});

describe("CalendarIntegrationService.syncEvents", () => {
    const RANGE = { from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" };

    it("reads every selected calendar with one connection lookup and records the sync time", async () => {
        const { CalendarIntegrationService } = await import("@/services/calendar-integration.service");
        repo.find.mockResolvedValue(await validRow());
        repo.update.mockImplementation(async (_id, data) => data);
        fetchMock.mockImplementation(async (url: string) => {
            const cal = decodeURIComponent(new URL(url).pathname.split("/calendars/")[1].split("/")[0]);
            return json(200, {
                items: [{ id: `${cal}-1`, summary: cal, start: { date: "2026-11-21" }, end: { date: "2026-11-22" } }],
            });
        });

        const out = await CalendarIntegrationService.syncEvents(TENANT, "google", { calendarIds: ["primary", "team"], ...RANGE });

        expect(repo.find).toHaveBeenCalledTimes(1);
        expect(repo.find).toHaveBeenCalledWith("ws-1", "user-1", "google");
        expect(out.events.map((e) => `${e.calendarId}/${e.id}`).sort()).toEqual(["primary/primary-1", "team/team-1"]);
        expect(out.failures).toEqual([]);
        expect(typeof out.syncedAt).toBe("string");
        const saved = repo.update.mock.calls.at(-1)![1];
        expect(saved.lastCalendarSyncAt).toBeInstanceOf(Date);
        expect(saved.status).toBe("connected");
        expect(JSON.stringify(out)).not.toContain("access-1");
    });

    it("reports one failing calendar without hiding the others and does not record a sync", async () => {
        const { CalendarIntegrationService } = await import("@/services/calendar-integration.service");
        repo.find.mockResolvedValue(await validRow());
        repo.update.mockResolvedValue({});
        fetchMock.mockImplementation(async (url: string) =>
            url.includes("/calendars/gone/")
                ? json(404, { error: "notFound" })
                : json(200, { items: [{ id: "ok-1", start: { date: "2026-11-21" }, end: { date: "2026-11-22" } }] })
        );

        const out = await CalendarIntegrationService.syncEvents(TENANT, "google", { calendarIds: ["primary", "gone"], ...RANGE });

        expect(out.events.map((e) => e.id)).toEqual(["ok-1"]);
        expect(out.failures).toEqual([{ calendarId: "gone", reason: "not_found", message: expect.any(String) }]);
        expect(repo.update.mock.calls.some(([, data]) => data.lastCalendarSyncAt)).toBe(false);
    });

    it("drops duplicate copies of the same event", async () => {
        const { CalendarIntegrationService } = await import("@/services/calendar-integration.service");
        repo.find.mockResolvedValue(await validRow());
        repo.update.mockResolvedValue({});
        const dup = { id: "same", start: { date: "2026-11-21" }, end: { date: "2026-11-22" } };
        fetchMock.mockImplementation(async () => json(200, { items: [dup, dup] }));

        const out = await CalendarIntegrationService.syncEvents(TENANT, "google", { calendarIds: ["primary"], ...RANGE });
        expect(out.events).toHaveLength(1);
    });

    it("surfaces an expired grant instead of an empty calendar", async () => {
        const { CalendarIntegrationService } = await import("@/services/calendar-integration.service");
        repo.find.mockResolvedValue({ ...(await validRow()), tokenExpiresAt: new Date(0) });
        repo.update.mockResolvedValue({});
        fetchMock.mockResolvedValue(json(400, { error: "invalid_grant" }));

        await expect(
            CalendarIntegrationService.syncEvents(TENANT, "google", { calendarIds: ["primary"], ...RANGE })
        ).rejects.toMatchObject({ code: "token_expired" });
    });
});

describe("calendar grid helpers", () => {
    it("covers whole weeks for the month view and single days for the day view", async () => {
        const { visibleRange } = await import("@/lib/calendar-view/grid");
        const anchor = new Date(2026, 10, 19); // Thu 19 Nov 2026
        const month = visibleRange("month", anchor, 0);
        expect(month.start).toEqual(new Date(2026, 10, 1)); // Sun 1 Nov
        expect(month.end).toEqual(new Date(2026, 11, 6)); // exclusive, after Sat 5 Dec
        const week = visibleRange("week", anchor, 1);
        expect(week.start).toEqual(new Date(2026, 10, 16));
        expect(week.end).toEqual(new Date(2026, 10, 23));
        const day = visibleRange("day", anchor, 0);
        expect(day.end.getTime() - day.start.getTime()).toBe(24 * 3600_000);
    });

    it("treats an all-day end date as exclusive and spreads multi-day events", async () => {
        const { eventsOnDay, toGridEvent } = await import("@/lib/calendar-view/grid");
        const ev = toGridEvent({ id: "x", calendarId: "primary", start: "2026-11-20", end: "2026-11-22", allDay: true } as never, "google");
        expect(eventsOnDay([ev], new Date(2026, 10, 20))).toHaveLength(1);
        expect(eventsOnDay([ev], new Date(2026, 10, 21))).toHaveLength(1);
        expect(eventsOnDay([ev], new Date(2026, 10, 22))).toHaveLength(0);
    });

    it("places overlapping timed events side by side", async () => {
        const { layoutTimedEvents, toGridEvent } = await import("@/lib/calendar-view/grid");
        const at = (id: string, s: number, e: number) =>
            toGridEvent({ id, calendarId: "primary", start: new Date(2026, 10, 20, s).toISOString(), end: new Date(2026, 10, 20, e).toISOString(), allDay: false } as never, "google");
        const placed = layoutTimedEvents([at("a", 9, 11), at("b", 10, 12), at("c", 13, 14)], new Date(2026, 10, 20));
        const byId = Object.fromEntries(placed.map((p) => [p.event.id, p]));
        expect(byId.a.columns).toBe(2);
        expect(byId.b.columns).toBe(2);
        expect(byId.a.column).not.toBe(byId.b.column);
        expect(byId.c).toMatchObject({ column: 0, columns: 1 });
        expect(byId.a.top).toBeCloseTo((9 / 24) * 100);
        expect(byId.a.height).toBeCloseTo((2 / 24) * 100);
    });

    it("clips an event that started the day before to the visible day", async () => {
        const { layoutTimedEvents, toGridEvent } = await import("@/lib/calendar-view/grid");
        const ev = toGridEvent({ id: "late", calendarId: "primary", start: new Date(2026, 10, 19, 22).toISOString(), end: new Date(2026, 10, 20, 2).toISOString(), allDay: false } as never, "google");
        const [placed] = layoutTimedEvents([ev], new Date(2026, 10, 20));
        expect(placed.top).toBe(0);
        expect(placed.height).toBeCloseTo((2 / 24) * 100);
    });

    it("builds event input from the form in the viewer's zone", async () => {
        const { formToEventInput } = await import("@/lib/calendar-view/grid");
        const allDay = formToEventInput({ title: " Offsite ", allDay: true, startDate: "2026-11-20", endDate: "2026-11-21", startTime: "", endTime: "", description: "", location: "", attendees: "a@b.com, c@d.com", addMeetLink: false }, "Asia/Kolkata");
        expect(allDay).toMatchObject({ title: "Offsite", start: "2026-11-20", end: "2026-11-22", attendees: ["a@b.com", "c@d.com"] });
        const timed = formToEventInput({ title: "Call", allDay: false, startDate: "2026-11-20", endDate: "2026-11-20", startTime: "09:00", endTime: "09:30", description: "", location: "", attendees: "", addMeetLink: true }, "Asia/Kolkata");
        expect(timed.start).toBe(new Date(2026, 10, 20, 9, 0).toISOString());
        expect(timed).toMatchObject({ timeZone: "Asia/Kolkata", addMeetLink: true, attendees: [] });
    });
});

describe("calendar edit and display helpers", () => {
    const original = {
        id: "e1",
        calendarId: "primary",
        title: "Review",
        description: null,
        location: null,
        start: "2026-11-20T09:00:00.000Z",
        end: "2026-11-20T10:00:00.000Z",
        allDay: false,
        organizerEmail: null,
        attendees: [{ email: "Guest@x.com", name: null, response: "accepted" }],
        webLink: null,
        meetingUrl: null,
    };

    it("sends only changed fields, so a title edit does not re-invite guests", async () => {
        const { diffEventInput, toGridEvent } = await import("@/lib/calendar-view/grid");
        const ev = toGridEvent(original as never, "google");
        const patch = diffEventInput(ev, { title: "Review v2", start: "2026-11-20T09:00:00Z", end: "2026-11-20T10:00:00Z", attendees: ["guest@x.com"], description: null, location: null, timeZone: "UTC" });
        expect(patch).toEqual({ title: "Review v2" });
        expect(diffEventInput(ev, { title: "Review", start: original.start, end: original.end, attendees: ["guest@x.com"] })).toBeNull();
        const moved = diffEventInput(ev, { title: "Review", start: "2026-11-20T11:00:00Z", end: "2026-11-20T12:00:00Z", attendees: ["guest@x.com", "new@x.com"], timeZone: "UTC" });
        expect(moved).toMatchObject({ start: "2026-11-20T11:00:00Z", end: "2026-11-20T12:00:00Z", timeZone: "UTC", attendees: ["guest@x.com", "new@x.com"] });
    });

    it("round-trips an all-day event through the form with an inclusive last day", async () => {
        const { eventToForm, formToEventInput, toGridEvent } = await import("@/lib/calendar-view/grid");
        const ev = toGridEvent({ ...original, allDay: true, start: "2026-11-20", end: "2026-11-23" } as never, "google");
        const form = eventToForm(ev);
        expect(form).toMatchObject({ startDate: "2026-11-20", endDate: "2026-11-22", allDay: true });
        expect(formToEventInput(form, "UTC")).toMatchObject({ start: "2026-11-20", end: "2026-11-23" });
    });

    it("shows HTML descriptions as plain text", async () => {
        const { descriptionToText } = await import("@/lib/calendar-view/grid");
        expect(descriptionToText('Agenda<br>1. <b>Intro</b> &amp; <a href="x">notes</a><script>alert(1)</script>')).toBe("Agenda\n1. Intro & notesalert(1)");
    });
});

describe("calendar date utilities", () => {
    it("does local-calendar arithmetic and formatting", async () => {
        const d = await import("@/lib/calendar-view/dates");
        expect(d.addMonths(new Date(2026, 0, 31), 1)).toEqual(new Date(2026, 1, 28));
        expect(d.startOfWeek(new Date(2026, 10, 19, 15), { weekStartsOn: 1 })).toEqual(new Date(2026, 10, 16));
        expect(d.startOfWeek(new Date(2026, 10, 15), { weekStartsOn: 1 })).toEqual(new Date(2026, 10, 9));
        expect(d.parseISO("2026-11-20")).toEqual(new Date(2026, 10, 20));
        expect(d.format(new Date(2026, 10, 5, 9, 7), "yyyy-MM-dd HH:mm")).toBe("2026-11-05 09:07");
        expect(d.format(new Date(2026, 10, 5), "EEEE, d MMMM yyyy")).toBe("Thursday, 5 November 2026");
        expect(d.format(new Date(2026, 10, 5), "d MMM")).toBe("5 Nov");
        expect(d.formatDistanceToNow(new Date(Date.now() - 5 * 60_000))).toBe("5 minutes ago");
    });

    it("titles each view", async () => {
        const { viewHeading } = await import("@/lib/calendar-view/grid");
        expect(viewHeading("month", new Date(2026, 10, 19), 0)).toBe("November 2026");
        expect(viewHeading("week", new Date(2026, 10, 19), 0)).toBe("15 – 21 November 2026");
        expect(viewHeading("week", new Date(2026, 11, 30), 0)).toBe("27 Dec 2026 – 2 Jan 2027");
    });
});
