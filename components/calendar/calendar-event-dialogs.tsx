"use client";

import { useEffect, useState, type FormEvent } from "react";
import { format } from "@/lib/calendar-view/dates";
import { AlignLeft, CalendarDays, Clock, Globe2, Loader2, MapPin, Pencil, Repeat, Trash2, Users, Video } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
    descriptionToText,
    diffEventInput,
    eventToForm,
    formatEventTime,
    formToEventInput,
    parseAttendees,
    type EventFormValues,
    type GridEvent,
} from "@/lib/calendar-view/grid";
import type { CalendarEntry } from "./use-calendar-workspace";
import type { CalendarEventInput, CalendarEventPatch } from "@/models/calendar-integration";

const CONTENT = "max-h-[92vh] w-[calc(100vw-24px)] max-w-lg overflow-y-auto border-slate-200 bg-white p-5 text-slate-900 dark:border-[#22304A] dark:bg-[#111B2E] dark:text-white sm:p-6";
const INPUT =
    "h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-[13px] text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-white";
const LABEL = "text-[11.5px] font-semibold text-slate-600 dark:text-slate-300";
const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const RESPONSE_LABEL: Record<string, string> = {
    accepted: "Accepted",
    declined: "Declined",
    tentative: "Maybe",
    needsAction: "Awaiting",
    tentativelyAccepted: "Maybe",
    notResponded: "Awaiting",
    none: "Awaiting",
    organizer: "Organizer",
};

/* ------------------------------------------------------------------ */
/* Details                                                             */
/* ------------------------------------------------------------------ */

export function EventDetailsDialog({
    event,
    calendar,
    color,
    onClose,
    onEdit,
    onDelete,
}: {
    event: GridEvent | null;
    calendar: CalendarEntry | undefined;
    color: string;
    onClose: () => void;
    onEdit: () => void;
    onDelete: () => void;
}) {
    const description = descriptionToText(event?.description);
    const zone = viewerZone();

    return (
        <Dialog open={Boolean(event)} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className={CONTENT}>
                {event && (
                    <>
                        <DialogHeader className="pr-10">
                            <div className="flex items-start gap-3">
                                <span className="mt-1.5 size-3 shrink-0 rounded-[4px]" style={{ backgroundColor: color }} />
                                <div className="min-w-0">
                                    <DialogTitle className="break-words text-[17px] font-bold">{event.title}</DialogTitle>
                                    <DialogDescription className="mt-0.5 text-[12.5px] text-slate-500 dark:text-slate-400">
                                        {format(event.startDate, "EEEE, d MMMM yyyy")} · {formatEventTime(event)}
                                    </DialogDescription>
                                </div>
                            </div>
                        </DialogHeader>

                        <div className="space-y-3 text-[13px]">
                            {event.recurringEventId && (
                                <Row icon={Repeat}>Part of a recurring series — changes apply to this occurrence only.</Row>
                            )}
                            {!event.allDay && event.timeZone && event.timeZone !== zone && (
                                <Row icon={Globe2}>
                                    Scheduled in {event.timeZone}; shown in your time ({zone}).
                                </Row>
                            )}
                            {calendar && (
                                <Row icon={CalendarDays}>
                                    {calendar.name}
                                    {calendar.accountEmail && <span className="text-slate-500 dark:text-slate-400"> · {calendar.accountEmail}</span>}
                                </Row>
                            )}
                            {event.location && <Row icon={MapPin}><span className="break-words">{event.location}</span></Row>}
                            {event.meetingUrl && (
                                <Row icon={Video}>
                                    <a href={event.meetingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center rounded-lg bg-indigo-600 px-3 text-[12px] font-bold text-white hover:bg-indigo-500">
                                        Join video meeting
                                    </a>
                                    <span className="mt-1 block break-all text-[11.5px] text-slate-500 dark:text-slate-400">{event.meetingUrl}</span>
                                </Row>
                            )}
                            {event.attendees.length > 0 && (
                                <Row icon={Users}>
                                    <span className="font-semibold">{event.attendees.length} guest{event.attendees.length === 1 ? "" : "s"}</span>
                                    <ul className="mt-1 space-y-1">
                                        {event.attendees.map((a) => (
                                            <li key={a.email} className="flex min-w-0 items-center justify-between gap-2 text-[12.5px]">
                                                <span className="min-w-0 truncate">
                                                    {a.name ? `${a.name} ` : ""}
                                                    <span className="text-slate-500 dark:text-slate-400">{a.name ? `<${a.email}>` : a.email}</span>
                                                    {event.organizerEmail?.toLowerCase() === a.email.toLowerCase() && <span className="ml-1 text-[10.5px] text-slate-400">(organizer)</span>}
                                                </span>
                                                {a.response && (
                                                    <span
                                                        className={cn(
                                                            "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                                                            a.response === "accepted"
                                                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                                                                : a.response === "declined"
                                                                  ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400"
                                                                  : "bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300"
                                                        )}
                                                    >
                                                        {RESPONSE_LABEL[a.response] ?? a.response}
                                                    </span>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                </Row>
                            )}
                            {description && (
                                <Row icon={AlignLeft}>
                                    <p className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300">{description}</p>
                                </Row>
                            )}
                        </div>

                        <DialogFooter className="flex-wrap">
                            {calendar?.canEdit ? (
                                <>
                                    <button type="button" onClick={onDelete} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 px-3 text-[12.5px] font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-400 dark:hover:bg-rose-500/10">
                                        <Trash2 className="size-3.5" /> Delete
                                    </button>
                                    <button type="button" onClick={onEdit} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-[12.5px] font-bold text-white hover:bg-indigo-500">
                                        <Pencil className="size-3.5" /> Edit
                                    </button>
                                </>
                            ) : (
                                <p className="text-[11.5px] text-slate-500 dark:text-slate-400">You have view-only access to this calendar.</p>
                            )}
                        </DialogFooter>
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}

function Row({ icon: Icon, children }: { icon: typeof Clock; children: React.ReactNode }) {
    return (
        <div className="flex gap-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-slate-400" />
            <div className="min-w-0 flex-1">{children}</div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Create / edit                                                       */
/* ------------------------------------------------------------------ */

export type EventFormState =
    | { mode: "create"; initial: EventFormValues }
    | { mode: "edit"; event: GridEvent };

export function EventFormDialog({
    state,
    calendars,
    defaultCalendarKey,
    onClose,
    onCreate,
    onUpdate,
}: {
    state: EventFormState | null;
    calendars: CalendarEntry[];
    defaultCalendarKey: string | null;
    onClose: () => void;
    onCreate: (calendar: CalendarEntry, input: CalendarEventInput) => Promise<void>;
    onUpdate: (event: GridEvent, patch: CalendarEventPatch) => Promise<void>;
}) {
    const editable = calendars.filter((c) => c.canEdit);
    const [values, setValues] = useState<EventFormValues | null>(null);
    const [calendarKeyValue, setCalendarKeyValue] = useState<string>("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!state) return;
        setError(null);
        setSaving(false);
        if (state.mode === "edit") {
            setValues(eventToForm(state.event));
            setCalendarKeyValue(`${state.event.provider}/${state.event.calendarId}`);
        } else {
            setValues(state.initial);
            const fallback = editable.find((c) => c.key === defaultCalendarKey) ?? editable.find((c) => c.primary) ?? editable[0];
            setCalendarKeyValue(fallback?.key ?? "");
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state]);

    const target = calendars.find((c) => c.key === calendarKeyValue);
    const editing = state?.mode === "edit" ? state.event : null;
    const set = <K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) => setValues((v) => (v ? { ...v, [key]: value } : v));

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (!values || !target || saving) return;
        if (!values.title.trim()) return setError("Add a title for the event.");
        const badEmail = parseAttendees(values.attendees).find((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
        if (badEmail) return setError(`"${badEmail}" isn't a valid email address.`);

        const input = formToEventInput(values, viewerZone());
        const startAt = Date.parse(input.start);
        if (Number.isNaN(startAt) || Number.isNaN(Date.parse(input.end))) return setError("Enter a valid start and end.");
        if (Date.parse(input.end) <= startAt) return setError("The end must be after the start.");
        if (target.provider !== "google") delete input.addMeetLink;

        setSaving(true);
        setError(null);
        try {
            if (editing) {
                const patch = diffEventInput(editing, input);
                if (patch) await onUpdate(editing, patch);
            } else {
                await onCreate(target, input);
            }
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Couldn't save the event.");
            setSaving(false);
        }
    };

    return (
        <Dialog open={Boolean(state)} onOpenChange={(open) => !open && !saving && onClose()}>
            <DialogContent className={CONTENT}>
                <DialogHeader>
                    <DialogTitle className="text-[16px] font-bold">{editing ? "Edit event" : "Create event"}</DialogTitle>
                    <DialogDescription className="text-[12px] text-slate-500 dark:text-slate-400">
                        {editing?.recurringEventId
                            ? "This changes only this occurrence of the recurring event."
                            : target?.provider === "prismconnex"
                              ? "Shared with everyone in your workspace."
                              : "Saved straight to your connected calendar."}
                    </DialogDescription>
                </DialogHeader>

                {values && (
                    <form onSubmit={submit} className="space-y-3.5">
                        <label className="block space-y-1">
                            <span className={LABEL}>Title</span>
                            <input autoFocus className={INPUT} value={values.title} onChange={(e) => set("title", e.target.value)} placeholder="Add title" maxLength={500} />
                        </label>

                        <label className="block space-y-1">
                            <span className={LABEL}>Calendar</span>
                            <select className={INPUT} value={calendarKeyValue} onChange={(e) => setCalendarKeyValue(e.target.value)} disabled={Boolean(editing)}>
                                {(editing ? calendars.filter((c) => c.key === calendarKeyValue) : editable).map((c) => (
                                    <option key={c.key} value={c.key}>
                                        {c.name}
                                        {c.accountEmail ? ` — ${c.accountEmail}` : ""}
                                    </option>
                                ))}
                            </select>
                            {!editing && editable.length === 0 && <span className="text-[11.5px] text-amber-600">None of your calendars allow new events.</span>}
                        </label>

                        <label className="flex items-center gap-2 text-[12.5px] font-medium">
                            <input type="checkbox" className="size-4 accent-indigo-600" checked={values.allDay} onChange={(e) => set("allDay", e.target.checked)} />
                            All-day event
                        </label>

                        <div className="grid grid-cols-2 gap-2.5">
                            <label className="block space-y-1">
                                <span className={LABEL}>Start date</span>
                                <input
                                    type="date"
                                    required
                                    className={INPUT}
                                    value={values.startDate}
                                    onChange={(e) => {
                                        const v = e.target.value;
                                        setValues((prev) => (prev ? { ...prev, startDate: v, endDate: prev.endDate < v ? v : prev.endDate } : prev));
                                    }}
                                />
                            </label>
                            {!values.allDay && (
                                <label className="block space-y-1">
                                    <span className={LABEL}>Start time</span>
                                    <input type="time" required className={INPUT} value={values.startTime} onChange={(e) => set("startTime", e.target.value)} />
                                </label>
                            )}
                            <label className={cn("block space-y-1", values.allDay && "col-start-2 row-start-1")}>
                                <span className={LABEL}>{values.allDay ? "Last day" : "End date"}</span>
                                <input type="date" required min={values.startDate} className={INPUT} value={values.endDate} onChange={(e) => set("endDate", e.target.value)} />
                            </label>
                            {!values.allDay && (
                                <label className="block space-y-1">
                                    <span className={LABEL}>End time</span>
                                    <input type="time" required className={INPUT} value={values.endTime} onChange={(e) => set("endTime", e.target.value)} />
                                </label>
                            )}
                        </div>
                        {!values.allDay && <p className="-mt-1.5 text-[11px] text-slate-400">Times are in your time zone ({viewerZone()}).</p>}

                        <label className="block space-y-1">
                            <span className={LABEL}>Location</span>
                            <input className={INPUT} value={values.location} onChange={(e) => set("location", e.target.value)} placeholder="Add location" maxLength={500} />
                        </label>

                        <label className="block space-y-1">
                            <span className={LABEL}>Guests</span>
                            <input className={INPUT} value={values.attendees} onChange={(e) => set("attendees", e.target.value)} placeholder="name@company.com, another@company.com" />
                            <span className="block text-[11px] text-slate-400">{target?.provider === "prismconnex" ? "Guest addresses are saved with the event. Email invitations are not sent." : "Guests receive an email invitation from your calendar."}</span>
                        </label>

                        {target?.provider === "google" &&
                            (editing?.meetingUrl ? (
                                <p className="flex items-center gap-2 text-[12px] text-slate-500 dark:text-slate-400">
                                    <Video className="size-4 text-indigo-500" /> This event already has a Google Meet link.
                                </p>
                            ) : (
                                <label className="flex items-center gap-2 text-[12.5px] font-medium">
                                    <input type="checkbox" className="size-4 accent-indigo-600" checked={values.addMeetLink} onChange={(e) => set("addMeetLink", e.target.checked)} />
                                    <Video className="size-4 text-indigo-500" /> Add Google Meet video conferencing
                                </label>
                            ))}

                        <label className="block space-y-1">
                            <span className={LABEL}>Description</span>
                            <textarea
                                className={cn(INPUT, "h-24 resize-y py-2")}
                                value={values.description}
                                onChange={(e) => set("description", e.target.value)}
                                placeholder="Agenda, notes or dial-in details"
                                maxLength={8000}
                            />
                        </label>

                        {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}

                        <DialogFooter className="mt-4">
                            <button type="button" onClick={onClose} disabled={saving} className="h-9 rounded-lg border border-slate-200 px-4 text-[12.5px] font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-[#22304A] dark:hover:bg-white/[0.05]">
                                Cancel
                            </button>
                            <button type="submit" disabled={saving || !target} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-[12.5px] font-bold text-white hover:bg-indigo-500 disabled:opacity-60">
                                {saving && <Loader2 className="size-3.5 animate-spin" />}
                                {saving ? "Saving…" : editing ? "Save changes" : "Create event"}
                            </button>
                        </DialogFooter>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    );
}

/* ------------------------------------------------------------------ */
/* Delete                                                              */
/* ------------------------------------------------------------------ */

export function DeleteEventDialog({
    event,
    onClose,
    onConfirm,
}: {
    event: GridEvent | null;
    onClose: () => void;
    onConfirm: (event: GridEvent) => Promise<void>;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        setBusy(false);
        setError(null);
    }, [event]);

    return (
        <Dialog open={Boolean(event)} onOpenChange={(open) => !open && !busy && onClose()}>
            <DialogContent className={cn(CONTENT, "max-w-sm")}>
                <DialogHeader>
                    <DialogTitle className="text-[16px] font-bold">Delete this event?</DialogTitle>
                    <DialogDescription className="text-[12.5px] text-slate-500 dark:text-slate-400">
                        “{event?.title}” will be removed from {event?.provider === "prismconnex" ? "the shared PrismConnex Calendar for everyone in your workspace" : "your connected calendar"}
                        {event?.provider !== "prismconnex" && event?.attendees.length ? " and guests will see it as cancelled" : ""}. This can’t be undone here.
                        {event?.recurringEventId ? " Only this occurrence is deleted." : ""}
                    </DialogDescription>
                </DialogHeader>
                {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}
                <DialogFooter>
                    <button type="button" onClick={onClose} disabled={busy} className="h-9 rounded-lg border border-slate-200 px-4 text-[12.5px] font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-[#22304A] dark:hover:bg-white/[0.05]">
                        Cancel
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                            if (!event) return;
                            setBusy(true);
                            try {
                                await onConfirm(event);
                                onClose();
                            } catch (err) {
                                setError(err instanceof Error ? err.message : "Couldn't delete the event.");
                                setBusy(false);
                            }
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-[12.5px] font-bold text-white hover:bg-rose-500 disabled:opacity-60"
                    >
                        {busy && <Loader2 className="size-3.5 animate-spin" />}
                        {busy ? "Deleting…" : "Delete event"}
                    </button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
