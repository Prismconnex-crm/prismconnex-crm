"use client";

import { useEffect, useState } from "react";
import { BellRing, Loader2 } from "lucide-react";

function decodeKey(value: string) {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function BrowserNotificationsControl() {
    const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
    const [subscribed, setSubscribed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");

    useEffect(() => {
        if (!("Notification" in window) || !("serviceWorker" in navigator)) { setPermission("unsupported"); return; }
        setPermission(Notification.permission);
        void navigator.serviceWorker.getRegistration("/").then((registration) => registration?.pushManager.getSubscription())
            .then((subscription) => setSubscribed(Boolean(subscription))).catch(() => undefined);
    }, []);

    const enable = async () => {
        setBusy(true); setMessage("");
        try {
            if (permission === "unsupported") throw new Error("This browser does not support desktop notifications.");
            const nextPermission = permission === "default" ? await Notification.requestPermission() : permission;
            setPermission(nextPermission);
            if (nextPermission !== "granted") throw new Error(nextPermission === "denied" ? "Notifications are blocked in your browser settings." : "Notification permission was not granted.");
            const keyResponse = await fetch("/api/notifications/push", { cache: "no-store" });
            const keyData = await keyResponse.json();
            if (!keyResponse.ok || !keyData.publicKey) throw new Error(keyData.error?.message ?? "Browser push is not configured on this server.");
            const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
            const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(keyData.publicKey) });
            const saveResponse = await fetch("/api/notifications/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(subscription.toJSON()) });
            const saveData = await saveResponse.json();
            if (!saveResponse.ok) throw new Error(saveData.error?.message ?? "Could not save this browser subscription.");
            setSubscribed(true); setMessage("Browser notifications enabled on this device.");
        } catch (error) { setMessage(error instanceof Error ? error.message : "Could not enable browser notifications."); }
        finally { setBusy(false); }
    };

    const disable = async () => {
        setBusy(true); setMessage("");
        try {
            const registration = await navigator.serviceWorker.getRegistration("/");
            const subscription = await registration?.pushManager.getSubscription();
            if (subscription) {
                const response = await fetch("/api/notifications/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: subscription.endpoint }) });
                if (!response.ok) throw new Error("Could not remove this browser subscription.");
                await subscription.unsubscribe();
            }
            setSubscribed(false); setMessage("Browser notifications disabled on this device.");
        } catch (error) { setMessage(error instanceof Error ? error.message : "Could not disable notifications."); }
        finally { setBusy(false); }
    };

    return <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3 dark:border-white/[0.08]">
        <BellRing className="size-4 text-indigo-500" aria-hidden="true" />
        <span className="flex-1 text-xs text-slate-600 dark:text-slate-300" role="status">{message || (permission === "denied" ? "Permission is blocked in browser settings." : permission === "unsupported" ? "This browser does not support push notifications." : subscribed ? "This device is subscribed to desktop notifications." : "Enable desktop alerts for this browser. Permission is requested only after clicking.")}</span>
        {subscribed ? <button type="button" onClick={() => void disable()} disabled={busy} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium disabled:opacity-60 dark:border-white/[0.12]">{busy && <Loader2 className="mr-1 inline size-3 animate-spin" />}Disable</button> : <button type="button" onClick={() => void enable()} disabled={busy || permission === "unsupported" || permission === "denied"} className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">{busy && <Loader2 className="mr-1 inline size-3 animate-spin" />}Enable Notifications</button>}
    </div>;
}
