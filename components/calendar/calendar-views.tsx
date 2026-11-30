"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, addMonths, format, isSameDay, isSameMonth, isToday, startOfDay } from "@/lib/calendar-view/dates";
import { CalendarX2, ChevronLeft, ChevronRight, MapPin, Repeat, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import {
    eventsInRange,
    eventsOnDay,
    formatEventTime,
    layoutTimedEvents,
    monthWeeks,
    tint,
    type GridEvent,
    type WeekStart,
} from "@/lib/calendar-view/grid";

/**
 * Presentational calendar views. All date maths lives in lib/calendar-view/grid
 * (node-tested); these components only lay out what it returns.
 */

export type ColorFor = (event: GridEvent) => string;

type ViewProps = {
    events: GridEvent[];
    colorFor: ColorFor;
    onOpenEvent: (event: GridEvent) => void;
    onCreateAt: (at: Date, allDay?: boolean) => void;
};

const HOUR_HEIGHT = 48;
const MAX_MONTH_CHIPS = 3;

function EventChip({ event, color, onOpen, compact }: { event: GridEvent; color: string; onOpen: () => void; compact?: boolean }) {
    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onOpen();
            }}
            title={`${event.title} · ${formatEventTime(event)}`}
            className={cn(
                "flex w-full min-w-0 items-center gap-1 rounded-[5px] px-1.5 text-left text-[11px] leading-[18px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
                event.allDay ? "font-semibold text-white" : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/[0.06]"
            )}
            style={event.allDay ? { backgroundColor: color } : undefined}
        >
            {!event.allDay && <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />}
            {!event.allDay && !compact && <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">{format(event.startDate, "HH:mm")}</span>}
            <span className="truncate">{event.title}</span>
        </button>
    );
}

/* ------------------------------------------------------------------ */
/* Month                                                               */
/* ------------------------------------------------------------------ */

export function MonthView({
    anchor,
    weekStartsOn,
    onShowDay,
    ...props
}: ViewProps & { anchor: Date; weekStartsOn: WeekStart; onShowDay: (day: Date) => void }) {
    const weeks = useMemo(() => monthWeeks(anchor, weekStartsOn), [anchor, weekStartsOn]);

    return (
        <div className="flex h-full min-h-[520px] flex-col">
            <div className="grid grid-cols-7 border-b border-slate-200 dark:border-[#22304A]">
                {weeks[0].map((day) => (
                    <div key={day.toISOString()} className="px-2 py-2 text-center text-[10.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <span className="hidden sm:inline">{format(day, "EEE")}</span>
                        <span className="sm:hidden">{format(day, "EEEEE")}</span>
                    </div>
                ))}
            </div>
            <div className="grid flex-1" style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
                {weeks.map((week) => (
                    <div key={week[0].toISOString()} className="grid grid-cols-7 border-b border-slate-200 last:border-b-0 dark:border-[#22304A]">
                        {week.map((day) => {
                            const dayEvents = eventsOnDay(props.events, day);
                            const extra = dayEvents.length - MAX_MONTH_CHIPS;
                            const inMonth = isSameMonth(day, anchor);
                            return (
                                <div
                                    key={day.toISOString()}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`${format(day, "EEEE d MMMM")}, ${dayEvents.length} events. Create event`}
                                    onClick={() => props.onCreateAt(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9))}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") props.onCreateAt(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9));
                                    }}
                                    className={cn(
                                        "group flex min-h-[72px] min-w-0 cursor-pointer flex-col gap-0.5 border-r border-slate-200 p-1 transition-colors last:border-r-0 hover:bg-slate-50 dark:border-[#22304A] dark:hover:bg-white/[0.03] sm:min-h-[96px]",
                                        !inMonth && "bg-slate-50/70 dark:bg-[#0B1220]/60"
                                    )}
                                >
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onShowDay(day);
                                        }}
                                        className={cn(
                                            "mx-auto flex size-6 items-center justify-center rounded-full text-[11.5px] font-semibold sm:mx-0",
                                            isToday(day)
                                                ? "bg-indigo-600 text-white"
                                                : inMonth
                                                  ? "text-slate-800 hover:bg-slate-200 dark:text-slate-100 dark:hover:bg-white/10"
                                                  : "text-slate-400 hover:bg-slate-200 dark:text-slate-500 dark:hover:bg-white/10"
                                        )}
                                        aria-label={`Show ${format(day, "d MMMM")}`}
                                    >
                                        {format(day, "d")}
                                    </button>
                                    {/* Phones: indicator dots. Larger screens: event chips. */}
                                    <div className="flex flex-wrap justify-center gap-0.5 sm:hidden">
                                        {dayEvents.slice(0, 4).map((event) => (
                                            <span key={event.key} className="size-1.5 rounded-full" style={{ backgroundColor: props.colorFor(event) }} />
                                        ))}
                                    </div>
                                    <div className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                                        {dayEvents.slice(0, MAX_MONTH_CHIPS).map((event) => (
                                            <EventChip key={event.key} event={event} color={props.colorFor(event)} onOpen={() => props.onOpenEvent(event)} />
                                        ))}
                                        {extra > 0 && (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onShowDay(day);
                                                }}
                                                className="rounded px-1.5 text-left text-[10.5px] font-semibold text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.06]"
                                            >
                                                +{extra} more
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ))}
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Week / Day (time grid)                                              */
/* ------------------------------------------------------------------ */

function NowLine() {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = window.setInterval(() => setNow(new Date()), 60_000);
        return () => window.clearInterval(id);
    }, []);
    const top = ((now.getHours() * 60 + now.getMinutes()) / (24 * 60)) * 100;
    return (
        <div className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: `${top}%` }}>
            <span className="-ml-1 size-2 rounded-full bg-rose-500" />
            <span className="h-px flex-1 bg-rose-500" />
        </div>
    );
}

export function TimeGridView({ days, ...props }: ViewProps & { days: Date[] }) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const hours = useMemo(() => Array.from({ length: 24 }, (_, h) => h), []);
    const firstDay = days[0]?.toISOString();

    useEffect(() => {
        // Open on the working day rather than midnight.
        if (scrollRef.current) scrollRef.current.scrollTop = HOUR_HEIGHT * 7.5;
    }, [firstDay]);

    const cols = `56px repeat(${days.length}, minmax(0, 1fr))`;
    const allDayByDay = days.map((day) => eventsOnDay(props.events, day).filter((e) => e.allDay));
    const hasAllDay = allDayByDay.some((list) => list.length > 0);

    return (
        <div className={cn("flex h-full min-h-[520px] flex-col", days.length > 1 && "min-w-[640px]")}>
            <div className="grid border-b border-slate-200 dark:border-[#22304A]" style={{ gridTemplateColumns: cols }}>
                <div />
                {days.map((day) => (
                    <div key={day.toISOString()} className="flex flex-col items-center gap-0.5 py-2">
                        <span className={cn("text-[10.5px] font-semibold uppercase tracking-wide", isToday(day) ? "text-indigo-600 dark:text-indigo-400" : "text-slate-500 dark:text-slate-400")}>
                            {format(day, "EEE")}
                        </span>
                        <span
                            className={cn(
                                "flex size-8 items-center justify-center rounded-full text-[15px] font-bold",
                                isToday(day) ? "bg-indigo-600 text-white" : "text-slate-800 dark:text-slate-100"
                            )}
                        >
                            {format(day, "d")}
                        </span>
                    </div>
                ))}
            </div>

            {hasAllDay && (
                <div className="grid border-b border-slate-200 dark:border-[#22304A]" style={{ gridTemplateColumns: cols }}>
                    <div className="self-center pr-2 text-right text-[10px] text-slate-400">all-day</div>
                    {allDayByDay.map((list, i) => (
                        <div key={days[i].toISOString()} className="flex min-w-0 flex-col gap-0.5 border-l border-slate-200 p-1 dark:border-[#22304A]">
                            {list.map((event) => (
                                <EventChip key={event.key} event={event} color={props.colorFor(event)} onOpen={() => props.onOpenEvent(event)} />
                            ))}
                        </div>
                    ))}
                </div>
            )}

            <div ref={scrollRef} className="relative flex-1 overflow-y-auto" style={{ maxHeight: "calc(100vh - 280px)", minHeight: 420 }}>
                <div className="grid" style={{ gridTemplateColumns: cols, height: HOUR_HEIGHT * 24 }}>
                    <div className="relative">
                        {hours.map((h) => (
                            <span key={h} className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-slate-400" style={{ top: h * HOUR_HEIGHT }}>
                                {h === 0 ? "" : `${String(h).padStart(2, "0")}:00`}
                            </span>
                        ))}
                    </div>
                    {days.map((day) => (
                        <div
                            key={day.toISOString()}
                            className="relative cursor-pointer border-l border-slate-200 dark:border-[#22304A]"
                            onClick={(e) => {
                                const rect = e.currentTarget.getBoundingClientRect();
                                const minutes = Math.floor((((e.clientY - rect.top) / rect.height) * 24 * 60) / 30) * 30;
                                const at = startOfDay(day);
                                at.setMinutes(minutes);
                                props.onCreateAt(at);
                            }}
                        >
                            {hours.map((h) => (
                                <div key={h} className="absolute inset-x-0 border-t border-slate-100 dark:border-white/[0.05]" style={{ top: h * HOUR_HEIGHT }} />
                            ))}
                            {isToday(day) && <NowLine />}
                            {layoutTimedEvents(props.events, day).map(({ event, top, height, column, columns }) => {
                                const color = props.colorFor(event);
                                return (
                                    <button
                                        key={event.key}
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            props.onOpenEvent(event);
                                        }}
                                        className="absolute z-10 overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left shadow-sm transition-shadow hover:z-30 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                                        style={{
                                            top: `${top}%`,
                                            height: `max(${height}%, 20px)`,
                                            left: `calc(${(column / columns) * 100}% + 2px)`,
                                            width: `calc(${100 / columns}% - 4px)`,
                                            borderLeftColor: color,
                                            backgroundColor: tint(color, 0.18),
                                        }}
                                    >
                                        <span className="block truncate text-[11px] font-semibold leading-tight text-slate-900 dark:text-white">{event.title}</span>
                                        <span className="block truncate text-[10px] leading-tight text-slate-600 dark:text-slate-300">{formatEventTime(event)}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Agenda                                                              */
/* ------------------------------------------------------------------ */

export function AgendaView({ start, end, calendarName, ...props }: ViewProps & { start: Date; end: Date; calendarName: (event: GridEvent) => string }) {
    const days = useMemo(() => {
        const list: { day: Date; events: GridEvent[] }[] = [];
        const inRange = eventsInRange(props.events, start, end);
        for (let day = start; day < end; day = addDays(day, 1)) {
            const todays = eventsOnDay(inRange, day);
            if (todays.length) list.push({ day, events: todays });
        }
        return list;
    }, [props.events, start, end]);

    if (!days.length) {
        return (
            <div className="flex min-h-[420px] flex-col items-center justify-center gap-3 p-8 text-center">
                <CalendarX2 className="size-10 text-slate-300 dark:text-slate-600" />
                <p className="text-[14px] font-semibold text-slate-800 dark:text-slate-100">No events in this period</p>
                <p className="max-w-sm text-[12.5px] text-slate-500 dark:text-slate-400">
                    Nothing is scheduled from {format(start, "d MMM")} to {format(addDays(end, -1), "d MMM yyyy")} in the selected calendars.
                </p>
                <button type="button" onClick={() => props.onCreateAt(new Date())} className="mt-1 h-9 rounded-lg bg-indigo-600 px-4 text-[12.5px] font-bold text-white hover:bg-indigo-500">
                    Create event
                </button>
            </div>
        );
    }

    return (
        <div className="divide-y divide-slate-200 dark:divide-[#22304A]">
            {days.map(({ day, events }) => (
                <section key={day.toISOString()} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:gap-6 sm:px-5">
                    <div className="flex w-32 shrink-0 items-baseline gap-2 sm:flex-col sm:gap-0">
                        <span className={cn("text-[22px] font-bold leading-none", isToday(day) ? "text-indigo-600 dark:text-indigo-400" : "text-slate-900 dark:text-white")}>{format(day, "d")}</span>
                        <span className="text-[11.5px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{format(day, "EEE, MMM")}</span>
                    </div>
                    <ul className="flex min-w-0 flex-1 flex-col gap-1.5">
                        {events.map((event) => {
                            const color = props.colorFor(event);
                            return (
                                <li key={event.key}>
                                    <button
                                        type="button"
                                        onClick={() => props.onOpenEvent(event)}
                                        className="flex w-full min-w-0 items-start gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-[#22304A] dark:bg-[#0B1220] dark:hover:bg-[#16233A]"
                                    >
                                        <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center gap-1.5">
                                                <span className="truncate text-[13px] font-semibold text-slate-900 dark:text-white">{event.title}</span>
                                                {event.recurringEventId && <Repeat className="size-3 shrink-0 text-slate-400" aria-label="Recurring" />}
                                            </span>
                                            <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                                                <span className="tabular-nums">{formatEventTime(event)}</span>
                                                <span>{calendarName(event)}</span>
                                                {event.location && (
                                                    <span className="inline-flex min-w-0 items-center gap-1">
                                                        <MapPin className="size-3 shrink-0" />
                                                        <span className="truncate">{event.location}</span>
                                                    </span>
                                                )}
                                                {event.meetingUrl && (
                                                    <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                                                        <Video className="size-3" /> Meet
                                                    </span>
                                                )}
                                            </span>
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Mini calendar                                                       */
/* ------------------------------------------------------------------ */

export function MiniCalendar({
    selected,
    weekStartsOn,
    events,
    onSelect,
}: {
    selected: Date;
    weekStartsOn: WeekStart;
    events: GridEvent[];
    onSelect: (day: Date) => void;
}) {
    const [month, setMonth] = useState(selected);
    useEffect(() => setMonth(selected), [selected]);
    const weeks = useMemo(() => monthWeeks(month, weekStartsOn), [month, weekStartsOn]);

    return (
        <div className="select-none">
            <div className="mb-1 flex items-center justify-between">
                <span className="text-[12.5px] font-bold text-slate-900 dark:text-white">{format(month, "MMMM yyyy")}</span>
                <div className="flex">
                    <button type="button" aria-label="Previous month" onClick={() => setMonth((m) => addMonths(m, -1))} className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10">
                        <ChevronLeft className="size-4" />
                    </button>
                    <button type="button" aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))} className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10">
                        <ChevronRight className="size-4" />
                    </button>
                </div>
            </div>
            <div className="grid grid-cols-7 text-center">
                {weeks[0].map((day) => (
                    <span key={day.toISOString()} className="py-1 text-[9.5px] font-semibold uppercase text-slate-400">
                        {format(day, "EEEEE")}
                    </span>
                ))}
                {weeks.flat().map((day) => {
                    const busy = eventsOnDay(events, day).length > 0;
                    const active = isSameDay(day, selected);
                    return (
                        <button
                            key={day.toISOString()}
                            type="button"
                            onClick={() => onSelect(day)}
                            aria-label={format(day, "EEEE d MMMM yyyy")}
                            aria-pressed={active}
                            className={cn(
                                "relative mx-auto flex size-7 items-center justify-center rounded-full text-[11px] tabular-nums transition-colors",
                                active
                                    ? "bg-indigo-600 font-bold text-white"
                                    : isToday(day)
                                      ? "font-bold text-indigo-600 ring-1 ring-indigo-500/60 dark:text-indigo-400"
                                      : isSameMonth(day, month)
                                        ? "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                                        : "text-slate-400 hover:bg-slate-100 dark:text-slate-600 dark:hover:bg-white/10"
                            )}
                        >
                            {format(day, "d")}
                            {busy && !active && <span className="absolute bottom-0.5 size-1 rounded-full bg-indigo-500" />}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
