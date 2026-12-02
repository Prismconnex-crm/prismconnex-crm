"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WORKSPACE_CALENDAR_KEY, type CalendarSource } from "@/lib/calendar-view/sources";
import type {
    CalendarConnectionDTO,
    CalendarEventDTO,
    CalendarEventInput,
    CalendarEventPatch,
    CalendarStatusResponse,
    CalendarSummaryDTO,
    CalendarSyncFailureDTO,
    CalendarSyncResponse,
} from "@/models/calendar-integration";
import { MAX_SYNC_CALENDARS } from "@/models/calendar-integration";
import { calendarKey, DEFAULT_EVENT_COLOR, toGridEvent, type GridEvent } from "@/lib/calendar-view/grid";
import { withCountryHolidays } from "@/lib/calendar-view/country-holidays";

/**
 * Data for the in-app calendar. Everything goes through this app's own API —
 * the browser never sees provider tokens. PrismConnex events are stored in
 * the workspace; external events are read from their providers for the
 * visible range on every open, range change and "Sync now".
 */

export type CalendarEntry = CalendarSummaryDTO & {
    provider: CalendarSource;
    key: string;
    accountEmail: string | null;
    color: string;
    suggestedHoliday?: boolean;
};

export type ProviderProblem = { provider: CalendarSource; message: string; reconnect: boolean };

type ApiFailure = { message: string; reason: string | null; status: number };

const SELECTION_STORAGE_KEY = "pcx.calendar.selected.v2";

async function readJson<T>(res: Response): Promise<T> {
    if (res.ok) return (await res.json()) as T;
    const body = (await res.json().catch(() => null)) as { error?: { message?: string; details?: { reason?: string } } } | null;
    const failure: ApiFailure = {
        status: res.status,
        reason: body?.error?.details?.reason ?? null,
        message:
            res.status === 401
                ? "Your session has expired. Sign in again to use the calendar."
                : body?.error?.message ?? "Something went wrong. Please try again.",
    };
    throw failure;
}

function asFailure(error: unknown): ApiFailure {
    if (error && typeof error === "object" && "message" in error && "status" in error) return error as ApiFailure;
    return { status: 0, reason: null, message: "Couldn't reach the server. Check your connection and try again." };
}

const needsReconnect = (failure: ApiFailure) =>
    failure.reason === "token_expired" || failure.reason === "permission_denied" || failure.reason === "not_connected";

function loadSelection(): Set<string> | null {
    try {
        const raw = window.localStorage.getItem(SELECTION_STORAGE_KEY);
        if (raw) return new Set(JSON.parse(raw) as string[]);
        const legacy = window.localStorage.getItem("pcx.calendar.selected.v1");
        return legacy ? new Set([...(JSON.parse(legacy) as string[]), WORKSPACE_CALENDAR_KEY]) : null;
    } catch {
        return null;
    }
}

function saveSelection(keys: Set<string>) {
    try {
        window.localStorage.setItem(SELECTION_STORAGE_KEY, JSON.stringify(Array.from(keys)));
    } catch {
        /* private mode or blocked storage: selection just isn't remembered */
    }
}

export function useCalendarWorkspace(range: { start: Date; end: Date }) {
    const [connections, setConnections] = useState<CalendarConnectionDTO[]>([]);
    const [calendars, setCalendars] = useState<CalendarEntry[]>([]);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [events, setEvents] = useState<GridEvent[]>([]);
    const [loadingSetup, setLoadingSetup] = useState(true);
    const [syncing, setSyncing] = useState(false);
    const [setupError, setSetupError] = useState<string | null>(null);
    const [problems, setProblems] = useState<ProviderProblem[]>([]);
    const [failures, setFailures] = useState<(CalendarSyncFailureDTO & { provider: CalendarSource })[]>([]);
    const [syncedAt, setSyncedAt] = useState<string | null>(null);
    const [syncError, setSyncError] = useState<string | null>(null);
    const syncRequest = useRef(0);

    /* -------------------- connections + calendar lists -------------------- */

    const loadSetup = useCallback(async () => {
        setLoadingSetup(true);
        setSetupError(null);
        try {
            const [external, native] = await Promise.allSettled([
                fetch("/api/integrations/calendar", { cache: "no-store" }).then(readJson<CalendarStatusResponse>),
                fetch("/api/workspace-calendar", { cache: "no-store" }).then(readJson<{ calendar: CalendarSummaryDTO }>),
            ]);
            const status = external.status === "fulfilled" ? external.value : null;
            if (external.status === "rejected") setSetupError(asFailure(external.reason).message);
            if (native.status === "rejected") setSetupError(asFailure(native.reason).message);
            if (status?.storageError) setSetupError(status.storageError);
            const usable = status?.connections.filter((c) => c.status !== "disconnected") ?? [];
            setConnections(usable);

            const nextProblems: ProviderProblem[] = [];
            const lists = await Promise.all(
                usable.map(async (connection) => {
                    try {
                        const { calendars: list } = await readJson<{ calendars: CalendarSummaryDTO[] }>(
                            await fetch(`/api/integrations/calendar/${connection.provider}/calendars`, { cache: "no-store" })
                        );
                        const available = connection.provider === "google" ? withCountryHolidays(list) : list;
                        return available.map<CalendarEntry>((c) => ({
                            ...c,
                            provider: connection.provider,
                            key: calendarKey(connection.provider, c.id),
                            accountEmail: connection.accountEmail,
                            color: c.color || DEFAULT_EVENT_COLOR,
                        }));
                    } catch (error) {
                        const failure = asFailure(error);
                        nextProblems.push({ provider: connection.provider, message: failure.message, reconnect: needsReconnect(failure) });
                        return [];
                    }
                })
            );
            const all = lists.flat().sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
            if (native.status === "fulfilled") all.unshift({
                ...native.value.calendar, provider: "prismconnex", key: WORKSPACE_CALENDAR_KEY,
                accountEmail: null, color: native.value.calendar.color || DEFAULT_EVENT_COLOR,
            });
            setCalendars(all);
            setProblems(nextProblems);

            const stored = loadSelection();
            const known = new Set(all.map((c) => c.key));
            const restored = stored ? new Set(Array.from(stored).filter((key) => known.has(key))) : null;
            // First visit: every calendar the person can see, up to the sync cap per account.
            const initial = restored ?? new Set(all.filter((c) => !c.suggestedHoliday).slice(0, MAX_SYNC_CALENDARS).map((c) => c.key));
            setSelected(initial);
        } catch (error) {
            setSetupError(asFailure(error).message);
        } finally {
            setLoadingSetup(false);
        }
    }, []);

    useEffect(() => {
        void loadSetup();
    }, [loadSetup]);

    const toggleCalendar = useCallback((key: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            saveSelection(next);
            return next;
        });
    }, []);

    /* ------------------------------- sync -------------------------------- */

    const rangeKey = `${range.start.toISOString()}|${range.end.toISOString()}`;
    const selectedKey = Array.from(selected).sort().join(",");

    const sync = useCallback(async () => {
        const request = ++syncRequest.current;
        const byProvider = new Map<CalendarSource, string[]>();
        for (const calendar of calendars) {
            if (!selected.has(calendar.key)) continue;
            const ids = byProvider.get(calendar.provider) ?? [];
            if (ids.length < MAX_SYNC_CALENDARS) ids.push(calendar.id);
            byProvider.set(calendar.provider, ids);
        }
        if (byProvider.size === 0) {
            setEvents([]);
            setFailures([]);
            setSyncing(false);
            return;
        }

        setSyncing(true);
        setSyncError(null);
        const [from, to] = rangeKey.split("|");
        const results = await Promise.all(
            Array.from(byProvider.entries()).map(async ([provider, ids]) => {
                const params = new URLSearchParams({ calendarIds: ids.join(","), from, to });
                try {
                    const data = await readJson<CalendarSyncResponse>(
                        await fetch(provider === "prismconnex" ? `/api/workspace-calendar/events?${params}` : `/api/integrations/calendar/${provider}/sync?${params}`, { cache: "no-store" })
                    );
                    return { provider, data, failure: null as ApiFailure | null };
                } catch (error) {
                    return { provider, data: null, failure: asFailure(error) };
                }
            })
        );
        // A newer range/selection was requested while this one ran: drop the stale answer.
        if (request !== syncRequest.current) return;

        const nextEvents: GridEvent[] = [];
        const nextFailures: (CalendarSyncFailureDTO & { provider: CalendarSource })[] = [];
        const nextProblems: ProviderProblem[] = [];
        let latest: string | null = null;
        for (const { provider, data, failure } of results) {
            if (data) {
                data.events.forEach((event: CalendarEventDTO) => nextEvents.push(toGridEvent(event, provider)));
                data.failures.forEach((f) => nextFailures.push({ ...f, provider }));
                if (data.syncedAt && (!latest || data.syncedAt > latest)) latest = data.syncedAt;
            } else if (failure) {
                nextProblems.push({ provider, message: failure.message, reconnect: provider !== "prismconnex" && needsReconnect(failure) });
            }
        }
        setEvents(nextEvents);
        setFailures(nextFailures);
        setProblems((prev) => [...prev.filter((p) => !results.some((r) => r.provider === p.provider)), ...nextProblems]);
        if (latest) setSyncedAt(latest);
        setSyncError(nextProblems.length && !nextEvents.length ? nextProblems[0].message : null);
        setSyncing(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [calendars, selectedKey, rangeKey]);

    useEffect(() => {
        if (!loadingSetup) void sync();
    }, [loadingSetup, sync]);

    /* ----------------------------- mutations ----------------------------- */

    const eventUrl = (provider: CalendarSource, calendarId: string, eventId?: string) =>
        provider === "prismconnex"
            ? `/api/workspace-calendar/events${eventId ? `/${encodeURIComponent(eventId)}` : ""}`
            : `/api/integrations/calendar/${provider}/events${eventId ? `/${encodeURIComponent(eventId)}` : ""}?calendarId=${encodeURIComponent(calendarId)}`;

    const mutate = useCallback(
        async (run: () => Promise<Response>) => {
            try {
                await readJson(await run());
            } catch (error) {
                throw new Error(asFailure(error).message);
            }
            await sync();
        },
        [sync]
    );

    const createEvent = useCallback(
        (calendar: CalendarEntry, input: CalendarEventInput) =>
            mutate(() =>
                fetch(eventUrl(calendar.provider, calendar.id), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(input),
                })
            ),
        [mutate]
    );

    const updateEvent = useCallback(
        (event: GridEvent, patch: CalendarEventPatch) =>
            mutate(() =>
                fetch(eventUrl(event.provider, event.calendarId, event.id), {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(patch),
                })
            ),
        [mutate]
    );

    const deleteEvent = useCallback(
        (event: GridEvent) => mutate(() => fetch(eventUrl(event.provider, event.calendarId, event.id), { method: "DELETE" })),
        [mutate]
    );

    const calendarByKey = useMemo(() => new Map(calendars.map((c) => [c.key, c])), [calendars]);
    const visibleEvents = useMemo(
        () => events.filter((event) => selected.has(calendarKey(event.provider, event.calendarId))),
        [events, selected]
    );

    return {
        connections,
        calendars,
        calendarByKey,
        selected,
        toggleCalendar,
        events: visibleEvents,
        loadingSetup,
        syncing,
        setupError,
        syncError,
        problems,
        failures,
        syncedAt,
        sync,
        reload: loadSetup,
        createEvent,
        updateEvent,
        deleteEvent,
    };
}

export type CalendarWorkspace = ReturnType<typeof useCalendarWorkspace>;
