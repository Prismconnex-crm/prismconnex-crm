"use client";

import Link from "next/link";
import { Reply } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { GmailMessage, GmailMessagePage, GmailMessageSummary, GmailStatus } from "@/models/gmail-integration";
import { GmailConnectionCard } from "./gmail-connection-card";

const panel = "rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#111B2E]";
const button = "rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold disabled:opacity-50 dark:border-white/10";
const field = "scrollbar-none w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-white/20";
async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(url, { ...options, cache: "no-store", signal: options.signal || AbortSignal.timeout(60_000), headers: { "Content-Type": "application/json", ...options.headers } });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message || "Gmail request failed.");
    return body;
}
function when(value: string) { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toLocaleString() : value; }
// HTML is isolated from CRM origin; scripts, forms, network resources and navigation are disabled.
function htmlDocument(html: string) {
    return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"><meta name="referrer" content="no-referrer"><style>html,body{scrollbar-width:none}::-webkit-scrollbar{display:none}body{font:14px system-ui;overflow-wrap:anywhere}img{max-width:100%}a{pointer-events:none}</style></head><body>${html}</body></html>`;
}

export function GmailMailSection() {
    const [status, setStatus] = useState<GmailStatus | null>(null);
    const [statusLoading, setStatusLoading] = useState(true);
    const [folder, setFolder] = useState<"inbox" | "sent">("inbox");
    const [query, setQuery] = useState("");
    const [search, setSearch] = useState("");
    const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
    const [nextPage, setNextPage] = useState<string | null>(null);
    const [page, setPage] = useState<string | undefined>();
    const [history, setHistory] = useState<(string | undefined)[]>([]);
    const [selected, setSelected] = useState<GmailMessage | null>(null);
    const [loading, setLoading] = useState(false);
    const [reading, setReading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [syncedAt, setSyncedAt] = useState<string | null>(null);
    const [reload, setReload] = useState(0);
    const [compose, setCompose] = useState(false);
    const [to, setTo] = useState("");
    const [subject, setSubject] = useState("");
    const [body, setBody] = useState("");
    const [replyBody, setReplyBody] = useState("");
    const readController = useRef<AbortController | null>(null);
    const emailBodyRef = useRef<HTMLDivElement | null>(null);
    const replyFormRef = useRef<HTMLFormElement | null>(null);
    const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
    const sendLock = useRef(false);
    const connected = status?.connection?.status === "connected" || status?.connection?.status === "error";
    const ready = connected && status?.mailboxReady;

    useEffect(() => {
        const controller = new AbortController();
        api<GmailStatus>("/api/integrations/gmail", { signal: controller.signal }).then(setStatus).catch(e => { if (!controller.signal.aborted) setError(e.message); }).finally(() => { if (!controller.signal.aborted) setStatusLoading(false); });
        return () => { controller.abort(); readController.current?.abort(); };
    }, []);
    useEffect(() => {
        if (!ready) return;
        const controller = new AbortController();
        readController.current?.abort(); setSelected(null); setReading(false); setReplyBody(""); setMessages([]); setNextPage(null);
        setLoading(true); setError(null);
        const params = new URLSearchParams({ folder, search }); if (page) params.set("pageToken", page);
        api<GmailMessagePage>(`/api/integrations/gmail/messages?${params}`, { signal: controller.signal }).then(data => {
            if (!controller.signal.aborted) { setMessages(data.messages); setNextPage(data.nextPageToken); setSyncedAt(new Date().toISOString()); }
        }).catch(e => { if (!controller.signal.aborted) setError(e.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [ready, folder, search, page, reload]);
    const openMessage = useCallback(async (id: string) => {
        readController.current?.abort(); const controller = new AbortController(); readController.current = controller;
        setReading(true); setSelected(null); setReplyBody(""); setError(null);
        try { const message = await api<GmailMessage>(`/api/integrations/gmail/messages/${encodeURIComponent(id)}`, { signal: controller.signal }); if (!controller.signal.aborted) setSelected(message); }
        catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Unable to read email."); }
        finally { if (!controller.signal.aborted) setReading(false); }
    }, []);
    function resetPage() { setPage(undefined); setHistory([]); }
    function focusReply() {
        const container = emailBodyRef.current;
        const form = replyFormRef.current;
        if (!container || !form || busy) return;
        replyInputRef.current?.focus({ preventScroll: true });
        container.scrollTo({
            top: container.scrollTop + form.getBoundingClientRect().top - container.getBoundingClientRect().top,
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        });
    }
    async function submit(event: FormEvent, reply: boolean) {
        event.preventDefault(); if (sendLock.current || (reply && !selected)) return;
        sendLock.current = true; setBusy(true); setError(null); setNotice(null);
        try {
            await api(reply ? `/api/integrations/gmail/messages/${encodeURIComponent(selected!.id)}/reply` : "/api/integrations/gmail/messages", {
                method: "POST", body: JSON.stringify(reply ? { body: replyBody } : { to: to.split(/[,;]/).map(value => value.trim()).filter(Boolean), subject, body }),
            });
            setNotice(reply ? "Reply sent through Gmail." : "Email sent through Gmail.");
            if (reply) setReplyBody(""); else { setCompose(false); setTo(""); setSubject(""); setBody(""); }
            resetPage(); setReload(value => value + 1);
        } catch (e) { setError(`${e instanceof Error ? e.message : "Unable to send."} If the request timed out, check Sent before retrying to avoid duplicates.`); }
        finally { sendLock.current = false; setBusy(false); }
    }
    async function disconnect() {
        if (sendLock.current) return;
        setBusy(true); setError(null);
        try {
            await api("/api/integrations/gmail", { method: "DELETE" });
            readController.current?.abort(); setStatus(previous => previous ? { ...previous, connection: null, mailboxReady: false } : previous);
            setMessages([]); setSelected(null); setCompose(false); setTo(""); setSubject(""); setBody(""); setReplyBody(""); setNotice("Gmail disconnected from PrismConnex.");
        } catch (e) { setError(e instanceof Error ? e.message : "Unable to disconnect."); }
        finally { setBusy(false); }
    }

    return <main className="flex h-full min-h-[720px] flex-col gap-4 overflow-hidden text-slate-900 dark:text-slate-100 [&>header]:shrink-0">
        <header className="flex flex-wrap items-start justify-between gap-3">
            <div><Link href="/app/integrations" className="text-sm text-indigo-600 dark:text-indigo-300">← Integrations</Link><h1 className="mt-2 text-2xl font-bold">Gmail</h1><p className="mt-1 text-sm text-slate-500">{status?.connection?.accountEmail || "Your Gmail mailbox in PrismConnex"}</p></div>
            {ready && <div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => setCompose(value => !value)}>Compose</button><button className={button} disabled={busy || loading} onClick={() => { resetPage(); setReload(value => value + 1); }}>Refresh & sync</button><button className={button} disabled={busy} onClick={() => void disconnect()}>Disconnect Gmail</button></div>}
        </header>
        {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">{error} <a href="/api/integrations/gmail/connect" className="underline">Reconnect Gmail</a></div>}
        {notice && <p role="status" className="text-sm text-emerald-600">{notice}</p>}
        {statusLoading ? <p role="status">Checking Gmail connection…</p> : !ready ? <div className="max-w-xl"><GmailConnectionCard /><p className="mt-3 text-sm text-slate-500">Connect or reconnect with permission to read and send email to open your mailbox.</p></div> : <>
            <p className="text-xs text-slate-500">Messages are loaded on demand from Gmail. Refresh syncs the current list; message content is not saved in the CRM. Opening a message does not mark it read in Gmail.{syncedAt && ` Last synced: ${when(syncedAt)}`}</p>
            {compose && <form onSubmit={event => void submit(event, false)} className={`${panel} max-h-[45%] shrink-0 space-y-3 overflow-y-auto scrollbar-none overscroll-contain`}><h2 className="font-semibold">New email</h2><label className="block text-sm">To<input required aria-label="To" className={`${field} mt-1`} value={to} onChange={event => setTo(event.target.value)} placeholder="name@example.com (separate recipients with commas)" disabled={busy} /></label><label className="block text-sm">Subject<input required maxLength={998} className={`${field} mt-1`} value={subject} onChange={event => setSubject(event.target.value)} disabled={busy} /></label><label className="block text-sm">Message<textarea required maxLength={50000} rows={6} className={`${field} mt-1`} value={body} onChange={event => setBody(event.target.value)} disabled={busy} /></label><button disabled={busy || !body.trim()} className={`${button} bg-indigo-600 text-white`}>{busy ? "Sending…" : "Send email"}</button></form>}
            <div className="flex shrink-0 flex-wrap items-center gap-2"><div role="group" aria-label="Mail folder" className="flex gap-2">{(["inbox", "sent"] as const).map(value => <button key={value} aria-pressed={folder === value} disabled={busy} className={`${button} ${folder === value ? "bg-indigo-600 text-white" : ""}`} onClick={() => { setFolder(value); resetPage(); }}>{value === "inbox" ? "Inbox" : "Sent"}</button>)}</div><form className="flex min-w-64 flex-1 gap-2" onSubmit={event => { event.preventDefault(); setSearch(query); resetPage(); setReload(value => value + 1); }}><input aria-label="Search Gmail" placeholder="Search this folder (e.g. from:someone@example.com)" className={field} maxLength={500} value={query} onChange={event => setQuery(event.target.value)} /><button className={button} disabled={busy}>Search</button></form></div>
            <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-4 lg:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.2fr)] lg:grid-rows-[minmax(0,1fr)]">
                <section className={`${panel} flex min-h-0 min-w-0 flex-col overflow-hidden`} aria-label="Message list"><h2 className="mb-3 shrink-0 font-semibold">{folder === "inbox" ? "Inbox" : "Sent emails"}</h2>{loading ? <p role="status">Loading messages…</p> : messages.length === 0 ? <p className="text-sm text-slate-500">{error ? "Messages could not be loaded." : "No messages found."}</p> : <ul className="min-h-0 flex-1 divide-y divide-slate-200 overflow-y-auto scrollbar-none overscroll-contain dark:divide-white/10">{messages.map(message => <li key={message.id}><button disabled={busy} aria-pressed={selected?.id === message.id} onClick={() => void openMessage(message.id)} className={`w-full rounded-md px-2 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/5 ${selected?.id === message.id ? "bg-indigo-50 dark:bg-indigo-900/20" : ""}`}><p className={`truncate text-sm ${message.unread ? "font-bold" : "font-medium"}`}>{message.subject || "(No subject)"}</p><p className="mt-1 truncate text-xs text-slate-500">{folder === "sent" ? message.to : message.from}</p><p className="mt-1 text-xs text-slate-500">{when(message.date)}</p><p className="mt-1 line-clamp-2 text-xs text-slate-500">{message.snippet}</p></button></li>)}</ul>}
                    <div className="mt-4 flex shrink-0 justify-between"><button className={button} disabled={busy || loading || history.length === 0} onClick={() => { setPage(history[history.length - 1]); setHistory(values => values.slice(0, -1)); }}>Previous</button><button className={button} disabled={busy || loading || !nextPage} onClick={() => { setHistory(values => [...values, page]); setPage(nextPage!); }}>Next</button></div>
                </section>
                <section className={`${panel} flex min-h-0 min-w-0 flex-col overflow-hidden`} aria-label="Email reader">{reading ? <p role="status">Loading email…</p> : selected ? <><div className="max-h-[45%] shrink-0 overflow-y-auto scrollbar-none overscroll-contain [overflow-wrap:anywhere]"><div className="flex items-start justify-between gap-3"><h2 className="min-w-0 flex-1 break-words text-lg font-semibold">{selected.subject || "(No subject)"}</h2>{folder === "inbox" && <button type="button" onClick={focusReply} disabled={busy} aria-controls="gmail-reply-form" className={`${button} inline-flex shrink-0 items-center gap-1.5 text-indigo-600 hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-indigo-300 dark:hover:bg-indigo-500/10`}><Reply className="size-4" aria-hidden="true" />Reply</button>}</div><dl className="my-3 space-y-1 break-words text-sm text-slate-500"><div><dt className="inline font-semibold">From: </dt><dd className="inline">{selected.from}</dd></div><div><dt className="inline font-semibold">To: </dt><dd className="inline">{selected.to}</dd></div><div><dt className="inline font-semibold">Date: </dt><dd className="inline">{when(selected.date)}</dd></div></dl></div>
                    <div ref={emailBodyRef} key={selected.id} role="region" aria-label="Email body" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto scrollbar-none overscroll-contain [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
                    {selected.text ? <div className="whitespace-pre-wrap break-words text-sm leading-6">{selected.text}</div> : selected.html ? <iframe title="Email content" sandbox="" referrerPolicy="no-referrer" srcDoc={htmlDocument(selected.html)} className="h-[420px] w-full rounded-lg bg-white" /> : <p className="text-sm text-slate-500">This email has no displayable text content.</p>}
                    <p className="mt-3 text-xs text-slate-500">Attachments are not downloaded. Remote images are blocked.</p>
                    {folder === "inbox" && <form ref={replyFormRef} id="gmail-reply-form" className="mt-5 space-y-2 border-t pt-4 dark:border-white/10" onSubmit={event => void submit(event, true)}><label className="block text-sm font-semibold">Reply to {selected.replyTo || selected.from}<textarea ref={replyInputRef} required rows={4} maxLength={50000} className={`${field} mt-2 font-normal`} value={replyBody} onChange={event => setReplyBody(event.target.value)} disabled={busy} /></label><button disabled={busy || !replyBody.trim()} className={`${button} bg-indigo-600 text-white`}>{busy ? "Sending…" : "Send reply"}</button></form>}
                    </div>
                </> : <p className="text-sm text-slate-500">Select an email to read it.</p>}</section>
            </div>
        </>}
    </main>;
}
