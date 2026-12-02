"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import type { GmailStatus } from "@/models/gmail-integration";
import { gmailErrorMessage } from "@/lib/integrations/gmail/errors";

const actionClass = "inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-200 px-3 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10";

async function readResponse(response: Response) {
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message || body.message || "Couldn't load the Gmail connection. Try again.");
    return body;
}

export function GmailConnectionCard() {
    const [data, setData] = useState<GmailStatus | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            setData(await readResponse(await fetch("/api/integrations/gmail", { cache: "no-store", signal: AbortSignal.timeout(20_000) })));
            setError(null);
        } catch (e) { setError(e instanceof Error ? e.message : "Couldn't reach the server."); }
        finally { setLoading(false); }
    }, []);
    useEffect(() => { void refresh(); }, [refresh]);

    async function run(action: "check" | "disconnect") {
        setBusy(true); setError(null); setNotice(null);
        let failure: string | null = null;
        try {
            await readResponse(await fetch(action === "check" ? "/api/integrations/gmail/check" : "/api/integrations/gmail", { method: action === "check" ? "POST" : "DELETE", signal: AbortSignal.timeout(45_000) }));
            setNotice(action === "check" ? "Gmail connection verified." : "Gmail disconnected from PrismConnex.");
        } catch (e) { failure = e instanceof Error ? e.message : "Couldn't update the connection."; }
        await refresh();
        if (failure) setError(failure);
        setBusy(false);
    }

    const connection = data?.connection;
    const connected = connection?.status === "connected";
    const label = loading ? "Checking…" : error || data?.storageError ? "Unable to check" : !data?.configured ? "Setup needed" : connected ? "Connected" : connection ? "Reconnect needed" : "Disconnected";
    const canConnect = data?.configured && !data.storageError && !error && !loading && !busy;
    return (
        <article className="flex min-h-[184px] flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-white/[0.08] dark:bg-[#0B1220]">
            <div className="flex items-start gap-3">
                <Image src="/images/gmail-current.svg" alt="" width={40} height={40} />
                <div className="min-w-0 flex-1"><h3 className="text-[15px] font-bold text-slate-900 dark:text-white">Gmail</h3><p className="mt-1 break-all text-[13px] text-slate-500 dark:text-slate-400">{connection?.accountEmail || "Google Workspace & personal Gmail"}</p></div>
                <span className={`rounded-2xl px-3 py-2 text-[12px] ${connected && !error ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300"}`}>{label}</span>
            </div>
            <p className="text-[13px] leading-5 text-slate-500 dark:text-slate-400">Read your inbox and sent emails, search, compose and reply through Gmail. Messages are loaded on demand and are not saved in the CRM.</p>
            {connection && !data?.mailboxReady && <p className="text-[12px] text-amber-700 dark:text-amber-300">Reconnect Gmail to grant the reading and sending permissions required for the mailbox.</p>}
            {data && !data.configured && <p className="break-words text-[12px] text-amber-700 dark:text-amber-300">Server setup needed: {data.missingEnv.join(", ")}. Add these to .env.local and restart the app.</p>}
            {(error || data?.storageError || connection?.lastError) && <p role="alert" className="text-[12px] text-red-600 dark:text-red-400">{error || data?.storageError || gmailErrorMessage(connection?.lastError)}</p>}
            {notice && <p role="status" className="text-[12px] text-emerald-700 dark:text-emerald-300">{notice}</p>}
            {connection?.lastCheckedAt && <p className="text-[12px] text-slate-500">Last checked: {new Date(connection.lastCheckedAt).toLocaleString()}</p>}
            <div className="mt-auto flex flex-wrap gap-2">
                {connected && data?.mailboxReady && <a href="/app/gmail" className={`${actionClass} bg-indigo-600 text-white`}>Open Gmail</a>}
                {canConnect && <a href="/api/integrations/gmail/connect" className={`${actionClass} border-transparent bg-indigo-600 text-white hover:bg-indigo-500`}>{connection ? "Reconnect Gmail" : "Connect Gmail"}</a>}
                {!canConnect && !connection && <button type="button" disabled className={actionClass}>Connect Gmail</button>}
                {connection && <>
                    <button type="button" disabled={busy || loading || !data?.configured} onClick={() => void run("check")} className={actionClass}>{busy ? "Updating…" : "Check connection"}</button>
                    <button type="button" disabled={busy || loading} onClick={() => void run("disconnect")} className={actionClass}>Disconnect</button>
                </>}
                {(error || data?.storageError || !data?.configured) && <button type="button" disabled={busy || loading} onClick={() => void refresh()} className={actionClass}>Refresh status</button>}
            </div>
            {data?.redirectUri && <details className="text-[12px] text-slate-500"><summary className="cursor-pointer">Google OAuth setup</summary><p className="mt-2">If Google shows redirect_uri_mismatch, add this exact Authorized redirect URI to the Google Cloud Web application client matching GOOGLE_CLIENT_ID:</p><code className="mt-1 block break-all">{data.redirectUri}</code></details>}
            {connection && <p className="text-[11px] text-slate-500">Disconnect removes this Gmail connection from PrismConnex. Manage Google-wide permissions in your Google Account.</p>}
        </article>
    );
}
