"use client";

import { useEffect, useRef, useState } from "react";
import { detectNewMail, type MailCursor, type MailPopup, type MailSnapshotResponse } from "@/lib/notifications/new-mail";

export function useNewMailPopup() {
    const [popup, setPopup] = useState<MailPopup | null>(null);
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
                if (!data.enabled) { cursors.current.clear(); setPopup(null); return; }
                const arrivals: MailPopup[] = [];
                for (const mailbox of data.mailboxes) {
                    const result = detectNewMail(cursors.current.get(mailbox.key), mailbox);
                    cursors.current.set(mailbox.key, result.cursor);
                    if (result.latest) arrivals.push({ ...result.latest, provider: mailbox.provider, key: `${mailbox.key}/${result.latest.id}` });
                }
                arrivals.sort((a, b) => Date.parse(b.receivedAt!) - Date.parse(a.receivedAt!));
                if (arrivals[0]) setPopup(arrivals[0]);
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

    useEffect(() => {
        if (!popup) return;
        const timer = window.setTimeout(() => setPopup(null), 10_000);
        return () => window.clearTimeout(timer);
    }, [popup]);

    return { popup, dismiss: () => setPopup(null) };
}
