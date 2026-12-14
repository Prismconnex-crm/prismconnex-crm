"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { NotificationDTO } from "@/models/notification";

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
    const clientRef = useRef<SupabaseClient | null>(null);

    const refresh = useCallback(async () => {
        try {
            const next = await responseFeed(await fetch("/api/notifications", { cache: "no-store" }));
            setFeed(next);
            setError("");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Notifications are unavailable.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        let active = true;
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
        return () => {
            active = false;
            window.clearInterval(timer);
            window.removeEventListener("focus", onFocus);
            if (channel && realtimeClient) void realtimeClient.removeChannel(channel);
            clientRef.current = null;
        };
    }, [refresh]);

    const mutate = useCallback(async (url: string, method: "PATCH" | "POST" | "DELETE", body?: unknown) => {
        try {
            const response = await fetch(url, {
                method,
                ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
            });
            setFeed(await responseFeed(response));
            setError("");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not update notifications.");
        }
    }, []);

    return {
        feed, loading, error, refresh,
        markRead: (id: string, read = true) => mutate(`/api/notifications/${encodeURIComponent(id)}`, "PATCH", { read }),
        markAllRead: () => mutate("/api/notifications/read-all", "POST"),
        deleteNotification: (id: string) => mutate(`/api/notifications/${encodeURIComponent(id)}`, "DELETE"),
    };
}
