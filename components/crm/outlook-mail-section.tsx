"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, Loader2, Mail, RefreshCw, Search, Send } from "lucide-react";
import type { OutlookMessageDTO, OutlookMessagePageDTO, OutlookMessageSummaryDTO } from "@/models/outlook-integration";
import type { CalendarEventDTO } from "@/models/calendar-integration";

type Status = { configured: boolean; connections: { provider: string; accountEmail: string | null; status: string; scopes: string; lastMailSyncAt: string | null; lastCalendarSyncAt: string | null }[] };
const card = "rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/[0.08] dark:bg-[#0B1220]";

export function OutlookMailSection() {
  const requestedProvider = useSearchParams().get("provider");
  // Account navigation must not carry a draft or message ID into another mailbox.
  return <OutlookMailbox key={requestedProvider ?? "default"} requestedProvider={requestedProvider} />;
}

function OutlookMailbox({ requestedProvider }: { requestedProvider: string | null }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [folder, setFolder] = useState<"inbox" | "sent">("inbox");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<OutlookMessagePageDTO | null>(null);
  const [selected, setSelected] = useState<OutlookMessageDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compose, setCompose] = useState(false);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [replying, setReplying] = useState(false);
  const [replyBody, setReplyBody] = useState("");
  const [events, setEvents] = useState<CalendarEventDTO[]>([]);
  const [eventTitle, setEventTitle] = useState("");
  const [eventStart, setEventStart] = useState("");
  const connection = status?.connections.find((item) => item.status === "connected" && item.provider === requestedProvider)
    ?? status?.connections.find((item) => item.status === "connected") ?? status?.connections[0];
  const provider = connection?.provider === "microsoft365" ? "microsoft365" : "outlook";
  const hasRead = Boolean(connection && /(^|\s)(https:\/\/graph\.microsoft\.com\/)?Mail\.Read(\s|$)/i.test(connection.scopes));
  const hasSend = Boolean(connection && /(^|\s)(https:\/\/graph\.microsoft\.com\/)?Mail\.Send(\s|$)/i.test(connection.scopes));
  const hasCalendar = Boolean(connection && /(^|\s)(https:\/\/graph\.microsoft\.com\/)?Calendars\.ReadWrite(\s|$)/i.test(connection.scopes));

  const loadStatus = useCallback(async () => {
    const response = await fetch("/api/integrations/outlook", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load Outlook connection status.");
    setStatus(await response.json() as Status);
  }, []);
  const loadMessages = useCallback(async (nextLink?: string) => {
    if (!hasRead) return;
    setBusy(true); setError(null);
    try {
      const params = new URLSearchParams({ provider, folder });
      if (search.trim()) params.set("search", search.trim());
      if (nextLink) params.set("nextLink", nextLink);
      const response = await fetch(`/api/integrations/outlook/messages?${params}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Could not load messages.");
      setPage(data as OutlookMessagePageDTO);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load Outlook mail."); }
    finally { setBusy(false); }
  }, [folder, hasRead, provider, search]);
  useEffect(() => { void loadStatus().catch((cause) => setError(cause.message)); }, [loadStatus]);
  useEffect(() => { if (hasRead) void loadMessages(); }, [hasRead, loadMessages]);

  const openMessage = async (message: OutlookMessageSummaryDTO) => {
    setBusy(true); setError(null);
    try { const response = await fetch(`/api/integrations/outlook/messages/${encodeURIComponent(message.id)}?provider=${provider}`); const data = await response.json(); if (!response.ok) throw new Error(data?.error?.message ?? "Could not open this message."); setSelected(data as OutlookMessageDTO); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open this message."); }
    finally { setBusy(false); }
  };
  const send = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    const recipients = to.split(/[;,\s]+/).filter(Boolean);
    if (!recipients.length || recipients.some((address) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))) { setError("Enter valid email addresses, separated by commas."); setBusy(false); return; }
    try { const response = await fetch(`/api/integrations/outlook/messages/send?provider=${provider}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: recipients, subject, body }) }); const data = await response.json(); if (!response.ok) throw new Error(data?.error?.message ?? "Could not send the message."); setCompose(false); setTo(""); setSubject(""); setBody(""); setError("Message sent."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not send the message."); }
    finally { setBusy(false); }
  };
  const reply = async (event: FormEvent) => {
    event.preventDefault(); if (!selected) return; setBusy(true); setError(null);
    try { const response = await fetch(`/api/integrations/outlook/messages/${encodeURIComponent(selected.id)}/reply?provider=${provider}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: replyBody }) }); const data = await response.json(); if (!response.ok) throw new Error(data?.error?.message ?? "Could not send the reply."); setReplyBody(""); setReplying(false); setError("Reply sent."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not send the reply."); }
    finally { setBusy(false); }
  };
  const sync = async () => { setBusy(true); setError(null); try { const response = await fetch(`/api/integrations/outlook/sync?provider=${provider}`, { method: "POST" }); const data = await response.json(); if (!response.ok) throw new Error(data?.error?.message ?? "Sync failed."); setError(data.mailCount === null ? `Calendar refreshed: ${data.eventCount} upcoming events. Authorize Mail.Read to include inbox mail.` : `Refreshed ${data.mailCount} messages and ${data.eventCount} upcoming events.`); if (hasRead) await loadMessages(); await loadStatus(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Sync failed."); } finally { setBusy(false); } };
  const loadEvents = useCallback(async () => { if (!hasCalendar) return; try { const response = await fetch(`/api/integrations/calendar/${provider}/events?limit=25`, { cache: "no-store" }); const data = await response.json(); if (!response.ok) throw new Error(data?.error?.message ?? "Could not load calendar events."); setEvents(data.events as CalendarEventDTO[]); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load calendar events."); } }, [hasCalendar, provider]);
  useEffect(() => { void loadEvents(); }, [loadEvents]);
  const createEvent = async (event: FormEvent) => { event.preventDefault(); const start = new Date(eventStart); if (Number.isNaN(start.getTime())) { setError("Choose a valid event time."); return; } const end = new Date(start.getTime() + 30 * 60_000); setBusy(true); try { const response = await fetch(`/api/integrations/calendar/${provider}/events`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: eventTitle, start: start.toISOString(), end: end.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }); const data = await response.json(); if (!response.ok) throw new Error(data?.error?.message ?? "Could not create event."); setEventTitle(""); await loadEvents(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create event."); } finally { setBusy(false); } };
  const renameEvent = async (item: CalendarEventDTO) => { const title = window.prompt("Update event title", item.title); if (!title?.trim()) return; setBusy(true); try { const response = await fetch(`/api/integrations/calendar/${provider}/events/${encodeURIComponent(item.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: title.trim() }) }); if (!response.ok) throw new Error("Could not update this event."); await loadEvents(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update event."); } finally { setBusy(false); } };
  const deleteEvent = async (item: CalendarEventDTO) => { if (!window.confirm(`Delete “${item.title}” from Outlook?`)) return; setBusy(true); try { const response = await fetch(`/api/integrations/calendar/${provider}/events/${encodeURIComponent(item.id)}`, { method: "DELETE" }); if (!response.ok) throw new Error("Could not delete this event."); await loadEvents(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete event."); } finally { setBusy(false); } };
  const messageList = useMemo(() => page?.messages ?? [], [page]);

  if (!status) return <main className="mx-auto max-w-6xl p-6"><div className={card}><Loader2 className="mr-2 inline size-4 animate-spin" />Loading Outlook…</div></main>;
  if (!status.configured) return <main className="mx-auto max-w-3xl space-y-4 p-6"><Link href="/app/integrations" className="text-sm text-indigo-600">← Integrations</Link><div className={card}><h1 className="text-xl font-semibold">Configure Microsoft Outlook</h1><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Add MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, and a 32+ character INTEGRATIONS_ENCRYPTION_KEY to .env.local, then restart the server.</p></div></main>;
  if (!connection || connection.status !== "connected") return <main className="mx-auto max-w-3xl space-y-4 p-6"><Link href="/app/integrations" className="text-sm text-indigo-600">← Integrations</Link><div className={card}><Mail className="mb-3 size-6 text-indigo-500" /><h1 className="text-xl font-semibold">Connect Outlook</h1><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Connect Outlook to manage mail and your Microsoft calendar. Microsoft remains the source of truth for events.</p><a className="mt-4 inline-flex rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white" href={`/api/integrations/calendar/${provider}/connect`}>Connect {provider === "outlook" ? "Outlook" : "Microsoft 365"}</a></div></main>;

  return <main className="mx-auto max-w-6xl space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><Link href="/app/integrations" className="inline-flex items-center gap-1 text-xs text-indigo-600"><ArrowLeft className="size-3" /> Integrations</Link><h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">Outlook Mail</h1><p className="text-sm text-slate-500">{connection.accountEmail ?? "Microsoft account"}</p></div><div className="flex gap-2"><button disabled={busy} onClick={() => void sync()} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm disabled:opacity-50"><RefreshCw className="size-4" />Sync Now</button><button disabled={busy} onClick={() => setCompose(true)} className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"><Send className="size-4" />Compose</button></div></header>
    {error && <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200"><AlertCircle className="mt-0.5 size-4 shrink-0" />{error}</div>}
    {!hasRead ? <section className={card}><h2 className="font-semibold">Authorize mailbox access</h2><p className="mt-1 text-sm text-slate-500">PrismConnex requests Mail.Read only when you open your mailbox.</p><a href={`/api/integrations/calendar/${provider}/connect?capability=mail.read`} className="mt-3 inline-flex rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Authorize Mail.Read</a></section> : <>
      <nav className="flex flex-wrap gap-2"><button onClick={() => { setFolder("inbox"); setSelected(null); }} className={`rounded-md px-3 py-2 text-sm ${folder === "inbox" ? "bg-indigo-600 text-white" : "border"}`}>Inbox</button><button onClick={() => { setFolder("sent"); setSelected(null); }} className={`rounded-md px-3 py-2 text-sm ${folder === "sent" ? "bg-indigo-600 text-white" : "border"}`}>Sent</button><form className="ml-auto flex gap-2" onSubmit={(e) => { e.preventDefault(); void loadMessages(); }}><input aria-label="Search messages" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search mail" className="w-48 rounded-md border bg-transparent px-3 text-sm" /><button className="rounded-md border px-3" aria-label="Search"><Search className="size-4" /></button></form></nav>
      {compose && <form onSubmit={send} className={`${card} max-h-[45vh] space-y-3 overflow-y-auto scrollbar-none overscroll-contain`}><h2 className="font-semibold">New message</h2><input required type="text" value={to} onChange={(e) => setTo(e.target.value)} placeholder="To (separate multiple addresses with commas)" className="scrollbar-none w-full rounded-md border bg-transparent px-3 py-2 text-sm" /><input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="scrollbar-none w-full rounded-md border bg-transparent px-3 py-2 text-sm" /><textarea required value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your message" rows={5} className="scrollbar-none w-full rounded-md border bg-transparent px-3 py-2 text-sm" />{!hasSend && <p className="text-xs text-amber-700">Sending requires separate Mail.Send consent. <a className="underline" href={`/api/integrations/calendar/${provider}/connect?capability=mail.send`}>Authorize sending</a>.</p>}<div className="flex justify-end gap-2"><button type="button" onClick={() => setCompose(false)} className="rounded-md border px-3 py-2 text-sm">Cancel</button><button disabled={busy || !hasSend} className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Sending…" : "Send"}</button></div></form>}
      <div className="grid h-[max(480px,calc(100dvh-300px))] min-h-0 grid-rows-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-4 lg:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.2fr)] lg:grid-rows-[minmax(0,1fr)]"><section aria-label="Message list" className={`${card} flex min-h-0 min-w-0 flex-col overflow-hidden p-0`}><div className="shrink-0 border-b p-3 text-sm font-semibold">{folder === "inbox" ? "Inbox" : "Sent items"}</div>{busy && !page ? <p className="p-4 text-sm text-slate-500"><Loader2 className="mr-2 inline size-4 animate-spin" />Loading messages…</p> : !messageList.length ? <p className="p-4 text-sm text-slate-500">No messages found.</p> : <ul tabIndex={0} aria-label="Messages" className="min-h-0 flex-1 overflow-y-auto scrollbar-none overscroll-contain">{messageList.map((message) => <li key={message.id}><button onClick={() => void openMessage(message)} className={`w-full border-b p-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.04] ${selected?.id === message.id ? "bg-indigo-50 dark:bg-indigo-500/10" : ""}`}><span className="block truncate text-sm font-semibold">{message.senderName ?? message.senderAddress ?? "Unknown sender"}</span><span className="block truncate text-xs">{message.subject}</span><span className="mt-1 block truncate text-xs text-slate-500">{message.preview}</span></button></li>)}</ul>}{page?.nextLink && <button disabled={busy} onClick={() => void loadMessages(page.nextLink!)} className="w-full shrink-0 p-3 text-sm font-semibold text-indigo-600 disabled:opacity-50">Load more</button>}</section>
      <section aria-label="Email reader" className={`${card} flex min-h-0 min-w-0 flex-col overflow-hidden`}>{selected ? <><div className="max-h-[45%] shrink-0 overflow-y-auto scrollbar-none overscroll-contain border-b pb-3 [overflow-wrap:anywhere]"><button onClick={() => setSelected(null)} className="mb-2 text-xs text-indigo-600">← Message list</button><h2 className="text-lg font-semibold">{selected.subject}</h2><p className="text-xs text-slate-500">{selected.senderName} · {selected.senderAddress} · {selected.receivedAt ? new Date(selected.receivedAt).toLocaleString() : ""}</p></div><div key={selected.id} role="region" aria-label="Email body" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto scrollbar-none overscroll-contain [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"><div className="whitespace-pre-wrap break-words py-4 text-sm">{selected.body}</div><button onClick={() => setReplying((value) => !value)} className="rounded-md border px-3 py-2 text-sm">Reply</button>{replying && <form onSubmit={reply} className="mt-3 space-y-2"><textarea required rows={4} value={replyBody} onChange={(e) => setReplyBody(e.target.value)} className="scrollbar-none w-full rounded-md border bg-transparent p-3 text-sm" placeholder="Write your reply" />{!hasSend && <p className="text-xs text-amber-700">Replying requires Mail.Send consent. <a className="underline" href={`/api/integrations/calendar/${provider}/connect?capability=mail.send`}>Authorize sending</a>.</p>}<button disabled={busy || !hasSend} className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Send reply</button></form>}</div></> : <div className="flex h-full min-h-0 items-center justify-center text-center text-sm text-slate-500"><div><Mail className="mx-auto mb-2 size-8 opacity-40" />Select a message to read it.</div></div>}</section></div>
      <section className={card}><h2 className="font-semibold">Outlook Calendar</h2><p className="mt-1 text-sm text-slate-500">Microsoft Outlook remains the source of truth for calendar events.</p>{!hasCalendar ? <a href={`/api/integrations/calendar/${provider}/connect?capability=calendar`} className="mt-3 inline-flex rounded-md border px-3 py-2 text-sm font-semibold">Authorize calendar access</a> : <><form onSubmit={createEvent} className="mt-3 flex flex-wrap gap-2"><input required value={eventTitle} onChange={(e) => setEventTitle(e.target.value)} placeholder="Event title" className="min-w-48 flex-1 rounded-md border bg-transparent px-3 py-2 text-sm" /><input required type="datetime-local" value={eventStart} onChange={(e) => setEventStart(e.target.value)} className="rounded-md border bg-transparent px-3 py-2 text-sm" /><button disabled={busy} className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Add event</button></form><ul className="mt-3 divide-y">{events.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span><strong>{item.title}</strong><span className="ml-2 text-xs text-slate-500">{new Date(item.start).toLocaleString()}</span></span><span className="flex gap-2"><button disabled={busy} onClick={() => void renameEvent(item)} className="text-xs text-indigo-600">Edit</button><button disabled={busy} onClick={() => void deleteEvent(item)} className="text-xs text-red-600">Delete</button></span></li>)}{events.length === 0 && <li className="py-3 text-sm text-slate-500">No upcoming events.</li>}</ul></>}</section>
    </>}
  </main>;
}
