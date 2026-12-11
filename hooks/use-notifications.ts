"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { NotificationDTO } from "@/models/notification";
import { detectNotificationArrivals, type NotificationCursor } from '@/lib/notifications/popups';

type NotificationFeed = { notifications: NotificationDTO[]; unreadCount: number };
const EMPTY: NotificationFeed = { notifications: [], unreadCount: 0 };

async function responseFeed(response: Response): Promise<NotificationFeed> {
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error?.message ?? "Notifications are unavailable.");
    return body as NotificationFeed;
}

export function useNotifications() {
    const [feed, setFeed] = useState<NotificationFeed>(EMPTY);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [popups, setPopups] = useState<NotificationDTO[]>([]);
    const [mutating, setMutating] = useState(false);
    const cursor = useRef<NotificationCursor>();
    const revision = useRef(0);
    const mutationActive = useRef(false);
    const mutationQueue = useRef<Promise<void>>(Promise.resolve());
    const pendingMutations = useRef(0);
    const refreshActive = useRef(false);
    const mounted = useRef(true);
    const clientRef = useRef<SupabaseClient | null>(null);
    const applyFeed = useCallback((next: NotificationFeed, clearPopups = false) => {
        const detected = detectNotificationArrivals(cursor.current, next.notifications);
        cursor.current = detected.cursor;
        setFeed(next);
        setPopups(current => [...(clearPopups ? [] : current.filter(item => next.notifications.some(n => n.id === item.id && !n.readAt))), ...detected.arrivals].slice(0, 100));
    }, []);
    const dismissPopup = useCallback(() => setPopups(current => current.slice(1)), []);
    const popup = popups[0] ?? null;
    const popupId = popup?.id;
    useEffect(() => {
        if (!popupId) return;
        let timer: number | undefined;
        const schedule = () => {
            window.clearTimeout(timer);
            if (document.visibilityState !== 'hidden') timer = window.setTimeout(dismissPopup, 90000);
        };
        schedule();
        document.addEventListener('visibilitychange', schedule);
        return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', schedule); };
    }, [popupId, dismissPopup]);

    const refresh = useCallback(async () => {
        if (mutationActive.current || refreshActive.current) return;
        refreshActive.current = true;
        const ticket = ++revision.current;
        try {
            const next = await responseFeed(await fetch("/api/notifications", { cache: "no-store" }));
            if (!mounted.current || ticket !== revision.current) return;
            applyFeed(next);
            setError("");
        } catch (cause) {
            if (!mounted.current || ticket !== revision.current) return;
            setError(cause instanceof Error ? cause.message : "Notifications are unavailable.");
        } finally {
            refreshActive.current = false;
            if (mounted.current && ticket === revision.current) setLoading(false);
        }
    }, [applyFeed]);

    useEffect(() => {
        let active = true;
        mounted.current = true;
        let channel: ReturnType<SupabaseClient["channel"]> | null = null;
        let realtimeClient: SupabaseClient | null = null;
        void refresh();

        const subscribe = async () => {
            try {
                const response = await fetch("/api/notifications/realtime-token", { cache: "no-store" });
                const config = await response.json().catch(() => null);
                if (!active || !response.ok || !config?.configured) return;
                const claims = JSON.parse(atob(config.accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
                const userId = typeof claims.sub === "string" ? claims.sub.toLowerCase() : "";
                if (!/^[0-9a-f-]{36}$/.test(userId)) return;

                realtimeClient = createClient(config.url, config.anonKey, {
                    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
                });
                clientRef.current = realtimeClient;
                await realtimeClient.realtime.setAuth(config.accessToken);
                if (!active) return;
                channel = realtimeClient.channel(`notifications:${userId}`, { config: { private: true } })
                    .on("broadcast", { event: "notification.created" }, () => { void refresh(); })
                    .subscribe((status) => {
                        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") void refresh();
                    });
            } catch {
                // Demo sessions have no Supabase access token; authenticated polling remains active.
            }
        };
        void subscribe();

        const timer = window.setInterval(() => void refresh(), 30_000);
        const onFocus = () => void refresh();
        window.addEventListener("focus", onFocus);
        window.addEventListener('pcx:notifications-updated', onFocus);
        return () => {
            active = false;
            mounted.current = false;
            refreshActive.current = false;
            window.clearInterval(timer);
            window.removeEventListener("focus", onFocus);
            window.removeEventListener('pcx:notifications-updated', onFocus);
            if (channel && realtimeClient) void realtimeClient.removeChannel(channel);
            clientRef.current = null;
        };
    }, [refresh]);

    const mutate = useCallback((url: string, method: "PATCH" | "POST" | "DELETE", body?: unknown) => {
        pendingMutations.current++;
        mutationActive.current = true;
        revision.current++;
        setMutating(true);
        const operation = async () => {
        try {
            if (!mounted.current) return;
            const response = await fetch(url, {
                method,
                ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
            });
            const next = await responseFeed(response);
            if (!mounted.current) return;
            applyFeed(next, url === '/api/notifications' && method === 'DELETE');
            setLoading(false);
            setError("");
        } catch (cause) {
            if (mounted.current) setError(cause instanceof Error ? cause.message : "Could not update notifications.");
        } finally {
            pendingMutations.current--;
            if (!pendingMutations.current) {
                mutationActive.current = false;
                if (mounted.current) setMutating(false);
            }
        }
        };
        const result = mutationQueue.current.then(operation, operation);
        mutationQueue.current = result;
        return result;
    }, [applyFeed]);

    return {
        feed, loading, error, refresh, mutating, popup, dismissPopup,
        clearAll: () => mutate('/api/notifications', 'DELETE'),
        markRead: (id: string, read = true) => mutate(`/api/notifications/${encodeURIComponent(id)}`, "PATCH", { read }),
        markAllRead: () => mutate("/api/notifications/read-all", "POST"),
        deleteNotification: (id: string) => mutate(`/api/notifications/${encodeURIComponent(id)}`, "DELETE"),
    };
}
