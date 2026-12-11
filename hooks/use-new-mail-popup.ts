"use client";

import { useEffect, useRef } from "react";
import { detectNewMail, type MailCursor, type MailSnapshotResponse } from "@/lib/notifications/new-mail";

export function useNewMailPopup() {
    const cursors = useRef(new Map<string, MailCursor>());

    useEffect(() => {
        let active = true;
        let running = false;
        const controller = new AbortController();
        const check = async () => {
            if (running || document.visibilityState === "hidden") return;
            running = true;
            try {
                const response = await fetch("/api/notifications/mail", { cache: "no-store", signal: controller.signal });
                if (!response.ok || !active) return;
                const data: MailSnapshotResponse = await response.json();
                if (!active) return;
                if (!data.enabled) { cursors.current.clear(); return; }
                for (const mailbox of data.mailboxes) {
                    const result = detectNewMail(cursors.current.get(mailbox.key), mailbox);
                    if (result.arrivals.length) {
                        const saved = await fetch('/api/notifications/mail', {
                            method: 'POST', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ provider: mailbox.provider, ids: result.arrivals.map(mail => mail.id) }), signal: controller.signal,
                        });
                        if (!saved.ok || !active) continue; // Retry without advancing this mailbox's cursor.
                        window.dispatchEvent(new Event('pcx:notifications-updated'));
                    }
                    cursors.current.set(mailbox.key, result.cursor);
                }
            } catch {
                // Keep the last successful baseline during temporary provider/network errors.
            } finally { running = false; }
        };
        void check();
        const timer = window.setInterval(() => void check(), 30_000);
        const onVisible = () => void check();
        window.addEventListener("focus", onVisible);
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            active = false; controller.abort(); window.clearInterval(timer);
            window.removeEventListener("focus", onVisible);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, []);

}
