"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { addDays, formatDistanceToNow } from "@/lib/calendar-view/dates";
import {
    AlertTriangle,
    CalendarDays,
    Check,
    ChevronLeft,
    ChevronRight,
    Loader2,
    PanelLeft,
    Plus,
    RefreshCw,
    Settings2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CALENDAR_PROVIDER_META, type CalendarProvider } from "@/lib/integrations/calendar/providers";
import {
    CALENDAR_VIEWS,
    calendarKey,
    DEFAULT_EVENT_COLOR,
    newEventForm,
    shiftAnchor,
    viewHeading,
    visibleRange,
    type CalendarView,
    type GridEvent,
    type WeekStart,
} from "@/lib/calendar-view/grid";
import { useCalendarWorkspace, type CalendarEntry } from "./use-calendar-workspace";
import { AgendaView, MiniCalendar, MonthView, TimeGridView } from "./calendar-views";
import { DeleteEventDialog, EventDetailsDialog, EventFormDialog, type EventFormState } from "./calendar-event-dialogs";

/**
 * /app/calendar — the connected Google (or Microsoft) calendars inside the CRM.
 * Opened from Integrations → Calendar → Manage calendars; the app shell's
 * sidebar and top bar stay in place because this is just another CRM section.
 */

const WEEK_STARTS_ON: WeekStart = 0;
const VIEW_STORAGE_KEY = "pcx.calendar.view.v1";
const VIEW_LABEL: Record<CalendarView, string> = { month: "Month", week: "Week", day: "Day", agenda: "Agenda" };

const PANEL = "rounded-xl border border-slate-200 bg-white shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]";
const TOOL_BUTTON =
    "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[12.5px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-200 dark:hover:bg-[#16233A]";

function readStoredView(): CalendarView {
    try {
        const stored = window.localStorage.getItem(VIEW_STORAGE_KEY) as CalendarView | null;
        if (stored && CALENDAR_VIEWS.includes(stored)) return stored;
    } catch {
        /* storage unavailable */
    }
    return typeof window !== "undefined" && window.innerWidth < 640 ? "agenda" : "month";
}

export function CalendarSection() {
    const [view, setView] = useState<CalendarView>("month");
    const [anchor, setAnchor] = useState(() => new Date());
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [openEvent, setOpenEvent] = useState<GridEvent | null>(null);
    const [formState, setFormState] = useState<EventFormState | null>(null);
    const [deleting, setDeleting] = useState<GridEvent | null>(null);
    const [, setTick] = useState(0);

    useEffect(() => setView(readStoredView()), []);
    useEffect(() => {
        // Keeps "Synced 2 minutes ago" honest without refetching.
        const id = window.setInterval(() => setTick((t) => t + 1), 30_000);
        return () => window.clearInterval(id);
    }, []);

    const changeView = (next: CalendarView) => {
        setView(next);
        try {
            window.localStorage.setItem(VIEW_STORAGE_KEY, next);
        } catch {
            /* storage unavailable */
        }
    };

    const range = useMemo(() => visibleRange(view, anchor, WEEK_STARTS_ON), [view, anchor]);
    const ws = useCalendarWorkspace(range);

    const colorFor = useCallback(
        (event: GridEvent) => event.color || ws.calendarByKey.get(calendarKey(event.provider, event.calendarId))?.color || DEFAULT_EVENT_COLOR,
        [ws.calendarByKey]
    );
    const calendarName = useCallback(
        (event: GridEvent) => ws.calendarByKey.get(calendarKey(event.provider, event.calendarId))?.name ?? event.calendarId,
        [ws.calendarByKey]
    );

    const openCreate = useCallback((at: Date = new Date(), allDay = false) => setFormState({ mode: "create", initial: newEventForm(at, allDay) }), []);
    const showDay = (day: Date) => {
        setAnchor(day);
        changeView("day");
    };

    const days = useMemo(() => {
        if (view !== "week" && view !== "day") return [];
        return Array.from({ length: view === "week" ? 7 : 1 }, (_, i) => addDays(range.start, i));
    }, [view, range.start]);

    const openCalendar = openEvent ? ws.calendarByKey.get(calendarKey(openEvent.provider, openEvent.calendarId)) : undefined;
    const canCreate = ws.calendars.some((c) => c.canEdit);
    const noConnection = !ws.loadingSetup && ws.connections.length === 0;

    const accounts = useMemo(() => {
        const groups = new Map<string, { provider: CalendarProvider; email: string | null; calendars: CalendarEntry[] }>();
        for (const calendar of ws.calendars) {
            const id = `${calendar.provider}:${calendar.accountEmail ?? ""}`;
            const group = groups.get(id) ?? { provider: calendar.provider, email: calendar.accountEmail, calendars: [] };
            group.calendars.push(calendar);
            groups.set(id, group);
        }
        return Array.from(groups.values());
    }, [ws.calendars]);

    if (noConnection) return <NotConnected error={ws.setupError} />;

    return (
        <div className="flex min-w-0 flex-col gap-4">
            {/* Header */}
            <header className={cn(PANEL, "flex flex-col gap-3 p-3 sm:p-4")}>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => setSidebarOpen((o) => !o)} className={cn(TOOL_BUTTON, "lg:hidden")} aria-label="Toggle calendars panel" aria-expanded={sidebarOpen}>
                        <PanelLeft className="size-4" />
                    </button>
                    <div className="mr-auto flex min-w-0 items-center gap-2">
                        <span className="hidden size-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400 sm:flex">
                            <CalendarDays className="size-5" />
                        </span>
                        <div className="min-w-0">
                            <h1 className="text-[16px] font-bold leading-tight text-slate-900 dark:text-white">Calendar</h1>
                            <SyncStatus syncing={ws.syncing || ws.loadingSetup} syncedAt={ws.syncedAt} problemCount={ws.failures.length + ws.problems.length} />
                        </div>
                    </div>
                    <button type="button" onClick={() => void ws.sync()} disabled={ws.syncing || ws.loadingSetup} className={TOOL_BUTTON}>
                        <RefreshCw className={cn("size-3.5", ws.syncing && "animate-spin")} />
                        <span className="hidden sm:inline">Sync now</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => openCreate()}
                        disabled={!canCreate}
                        title={canCreate ? undefined : "None of your calendars allow new events"}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-[12.5px] font-bold text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
                    >
                        <Plus className="size-4" />
                        <span className="hidden sm:inline">Create event</span>
                    </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => setAnchor(new Date())} className={TOOL_BUTTON}>
                        Today
                    </button>
                    <div className="flex">
                        <button type="button" aria-label="Previous" onClick={() => setAnchor((a) => shiftAnchor(view, a, -1))} className={cn(TOOL_BUTTON, "rounded-r-none px-2")}>
                            <ChevronLeft className="size-4" />
                        </button>
                        <button type="button" aria-label="Next" onClick={() => setAnchor((a) => shiftAnchor(view, a, 1))} className={cn(TOOL_BUTTON, "-ml-px rounded-l-none px-2")}>
                            <ChevronRight className="size-4" />
                        </button>
                    </div>
                    <h2 className="mr-auto min-w-0 truncate text-[15px] font-bold text-slate-900 dark:text-white sm:text-[17px]" aria-live="polite">
                        {viewHeading(view, anchor, WEEK_STARTS_ON)}
                    </h2>
                    <div role="tablist" aria-label="Calendar view" className="flex w-full rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-[#22304A] dark:bg-[#0B1220] sm:w-auto">
                        {CALENDAR_VIEWS.map((v) => (
                            <button
                                key={v}
                                type="button"
                                role="tab"
                                aria-selected={view === v}
                                onClick={() => changeView(v)}
                                className={cn(
                                    "h-8 flex-1 rounded-md px-3 text-[12px] font-semibold transition-colors sm:flex-none",
                                    view === v
                                        ? "bg-white text-indigo-700 shadow-sm dark:bg-[#16233A] dark:text-white"
                                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                                )}
                            >
                                {VIEW_LABEL[v]}
                            </button>
                        ))}
                    </div>
                </div>
            </header>

            <Banners ws={ws} />

            <div className="flex min-w-0 flex-col gap-4 lg:flex-row">
                {/* Sidebar */}
                <aside className={cn("w-full shrink-0 flex-col gap-4 lg:flex lg:w-[260px]", sidebarOpen ? "flex" : "hidden")}>
                    <div className={cn(PANEL, "p-3")}>
                        <MiniCalendar
                            selected={anchor}
                            weekStartsOn={WEEK_STARTS_ON}
                            events={ws.events}
                            onSelect={(day) => {
                                setAnchor(day);
                                setSidebarOpen(false);
                            }}
                        />
                    </div>

                    <div className={cn(PANEL, "p-3")}>
                        <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">My calendars</h3>
                        {ws.loadingSetup ? (
                            <div className="space-y-2">
                                {[0, 1, 2].map((i) => (
                                    <div key={i} className="h-5 animate-pulse rounded bg-slate-100 dark:bg-white/[0.06]" />
                                ))}
                            </div>
                        ) : ws.calendars.length === 0 ? (
                            <p className="text-[12px] text-slate-500 dark:text-slate-400">No calendars could be loaded.</p>
                        ) : (
                            <div className="space-y-3">
                                {accounts.map((account) => (
                                    <div key={`${account.provider}:${account.email}`}>
                                        {accounts.length > 1 && (
                                            <p className="mb-1 truncate text-[10.5px] font-semibold text-slate-400">{account.email ?? CALENDAR_PROVIDER_META[account.provider].label}</p>
                                        )}
                                        <ul className="space-y-0.5">
                                            {account.calendars.map((calendar) => {
                                                const on = ws.selected.has(calendar.key);
                                                const failed = ws.failures.some((f) => f.provider === calendar.provider && f.calendarId === calendar.id);
                                                return (
                                                    <li key={calendar.key}>
                                                        <label className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12.5px] text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-white/[0.04]">
                                                            <input type="checkbox" className="sr-only" checked={on} onChange={() => ws.toggleCalendar(calendar.key)} />
                                                            <span
                                                                className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border-2"
                                                                style={{ borderColor: calendar.color, backgroundColor: on ? calendar.color : "transparent" }}
                                                                aria-hidden
                                                            >
                                                                {on && <Check className="size-3 text-white" strokeWidth={3} />}
                                                            </span>
                                                            <span className="min-w-0 flex-1 truncate">{calendar.name}</span>
                                                            {failed && <AlertTriangle className="size-3.5 shrink-0 text-amber-500" aria-label="Couldn't load this calendar" />}
                                                            {!calendar.canEdit && <span className="shrink-0 text-[9.5px] text-slate-400">view</span>}
                                                        </label>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className={cn(PANEL, "p-3")}>
                        <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Connected accounts</h3>
                        <ul className="space-y-2">
                            {ws.connections.map((connection) => {
                                const problem = ws.problems.find((p) => p.provider === connection.provider);
                                const ok = connection.status === "connected" && !problem;
                                return (
                                    <li key={connection.provider} className="flex items-start gap-2">
                                        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", ok ? "bg-emerald-500" : "bg-amber-500")} />
                                        <div className="min-w-0 flex-1">
                                            <p className="text-[12px] font-semibold text-slate-800 dark:text-slate-100">{CALENDAR_PROVIDER_META[connection.provider].label}</p>
                                            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{connection.accountEmail ?? "Account connected"}</p>
                                            {!ok && (
                                                <a href={`/api/integrations/calendar/${connection.provider}/connect`} className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
                                                    Reconnect
                                                </a>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                        <Link href="/app/integrations" className="mt-3 inline-flex items-center gap-1 text-[11.5px] font-semibold text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400">
                            <Settings2 className="size-3.5" /> Manage connections
                        </Link>
                    </div>
                </aside>

                {/* Main grid */}
                <main className={cn(PANEL, "relative min-w-0 flex-1 overflow-hidden")}>
                    {ws.loadingSetup ? (
                        <div className="flex min-h-[520px] items-center justify-center gap-2 text-[13px] text-slate-500 dark:text-slate-400">
                            <Loader2 className="size-4 animate-spin" /> Loading your calendars…
                        </div>
                    ) : (
                        <div className={cn("h-full", view === "week" && "overflow-x-auto")}>
                            {view === "month" && (
                                <MonthView anchor={anchor} weekStartsOn={WEEK_STARTS_ON} events={ws.events} colorFor={colorFor} onOpenEvent={setOpenEvent} onCreateAt={openCreate} onShowDay={showDay} />
                            )}
                            {(view === "week" || view === "day") && (
                                <TimeGridView days={days} events={ws.events} colorFor={colorFor} onOpenEvent={setOpenEvent} onCreateAt={openCreate} />
                            )}
                            {view === "agenda" && (
                                <AgendaView start={range.start} end={range.end} events={ws.events} colorFor={colorFor} calendarName={calendarName} onOpenEvent={setOpenEvent} onCreateAt={openCreate} />
                            )}
                        </div>
                    )}
                    {ws.syncing && !ws.loadingSetup && (
                        <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-indigo-100 dark:bg-indigo-500/10">
                            <div className="h-full w-1/3 animate-[pulse_1s_ease-in-out_infinite] bg-indigo-500" />
                        </div>
                    )}
                </main>
            </div>

            <EventDetailsDialog
                event={openEvent}
                calendar={openCalendar}
                color={openEvent ? colorFor(openEvent) : DEFAULT_EVENT_COLOR}
                onClose={() => setOpenEvent(null)}
                onEdit={() => {
                    if (openEvent) setFormState({ mode: "edit", event: openEvent });
                    setOpenEvent(null);
                }}
                onDelete={() => {
                    setDeleting(openEvent);
                    setOpenEvent(null);
                }}
            />
            <EventFormDialog
                state={formState}
                calendars={ws.calendars}
                defaultCalendarKey={ws.calendars.find((c) => c.primary && c.canEdit && ws.selected.has(c.key))?.key ?? null}
                onClose={() => setFormState(null)}
                onCreate={ws.createEvent}
                onUpdate={ws.updateEvent}
            />
            <DeleteEventDialog event={deleting} onClose={() => setDeleting(null)} onConfirm={ws.deleteEvent} />
        </div>
    );
}

function SyncStatus({ syncing, syncedAt, problemCount }: { syncing: boolean; syncedAt: string | null; problemCount: number }) {
    if (syncing) {
        return (
            <p className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <Loader2 className="size-3 animate-spin" /> Syncing with your calendar…
            </p>
        );
    }
    return (
        <p className={cn("text-[11px]", problemCount ? "text-amber-600 dark:text-amber-400" : "text-slate-500 dark:text-slate-400")}>
            {problemCount
                ? `Partly synced · ${problemCount} issue${problemCount === 1 ? "" : "s"}`
                : syncedAt
                  ? `Synced ${formatDistanceToNow(new Date(syncedAt))}`
                  : "Not synced yet"}
            {problemCount > 0 && syncedAt ? ` · last full sync ${formatDistanceToNow(new Date(syncedAt))}` : ""}
        </p>
    );
}

function Banners({ ws }: { ws: ReturnType<typeof useCalendarWorkspace> }) {
    const messages: { key: string; text: string; reconnect?: CalendarProvider }[] = [];
    if (ws.setupError) messages.push({ key: "setup", text: ws.setupError });
    ws.problems.forEach((p) =>
        messages.push({ key: `p:${p.provider}`, text: `${CALENDAR_PROVIDER_META[p.provider].label}: ${p.message}`, reconnect: p.reconnect ? p.provider : undefined })
    );
    if (ws.failures.length) {
        const names = ws.failures.map((f) => ws.calendarByKey.get(calendarKey(f.provider, f.calendarId))?.name ?? f.calendarId);
        messages.push({ key: "failures", text: `Couldn't load ${names.join(", ")}. ${ws.failures[0].message}` });
    }
    if (!messages.length) return null;
    return (
        <div className="space-y-2">
            {messages.map((m) => (
                <div key={m.key} role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    <AlertTriangle className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1">{m.text}</span>
                    {m.reconnect && (
                        <a href={`/api/integrations/calendar/${m.reconnect}/connect`} className="rounded-md bg-amber-600 px-2.5 py-1 text-[11.5px] font-bold text-white hover:bg-amber-500">
                            Reconnect
                        </a>
                    )}
                </div>
            ))}
        </div>
    );
}

function NotConnected({ error }: { error: string | null }) {
    return (
        <div className={cn(PANEL, "mx-auto flex max-w-lg flex-col items-center gap-3 p-8 text-center")}>
            <span className="flex size-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400">
                <CalendarDays className="size-6" />
            </span>
            <h1 className="text-[17px] font-bold text-slate-900 dark:text-white">Connect a calendar</h1>
            <p className="text-[13px] text-slate-500 dark:text-slate-400">
                {error ?? "Connect Google Calendar to see and manage your events here without leaving PrismConnex."}
            </p>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
                <a href="/api/integrations/calendar/google/connect" className="inline-flex h-9 items-center rounded-lg bg-indigo-600 px-4 text-[12.5px] font-bold text-white hover:bg-indigo-500">
                    Connect Google Calendar
                </a>
                <Link href="/app/integrations" className={TOOL_BUTTON}>
                    Go to Integrations
                </Link>
            </div>
        </div>
    );
}
