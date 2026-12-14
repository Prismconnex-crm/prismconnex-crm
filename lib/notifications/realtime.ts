import type { NotificationDTO } from "@/models/notification";

export function notificationTopic(supabaseUserId: string | null | undefined) {
    if (!supabaseUserId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(supabaseUserId)) return null;
    return `notifications:${supabaseUserId.toLowerCase()}`;
}

export async function broadcastNotification(supabaseUserId: string | null | undefined, notification: NotificationDTO) {
    const baseUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, "");
    const serverKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const topic = notificationTopic(supabaseUserId);
    if (!baseUrl || !serverKey || !topic) return false;

    const endpoint = `${baseUrl}/realtime/v1/api/broadcast/${encodeURIComponent(topic)}/events/notification.created?private=true`;
    try {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: { apikey: serverKey, "Content-Type": "application/json" },
            body: JSON.stringify({ notification }),
            cache: "no-store",
        });
        if (!response.ok) console.warn("[notifications] Realtime broadcast failed", { status: response.status });
        return response.ok;
    } catch {
        console.warn("[notifications] Realtime broadcast unreachable");
        return false;
    }
}
