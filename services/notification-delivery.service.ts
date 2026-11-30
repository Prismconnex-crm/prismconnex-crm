import nodemailer from "nodemailer";
import { sendNotification, setVapidDetails } from "web-push";
import { decryptSecret } from "@/lib/integrations/token-crypto";
import { NotificationRepository } from "@/repositories/notification.repository";
import { IntegrationConnectionRepository } from "@/repositories/integration-connection.repository";
import { NotificationService } from "@/services/notification.service";
import { CalendarIntegrationService } from "@/services/calendar-integration.service";

function env(name: string) { return process.env[name]?.trim() ?? ""; }

export class NotificationDeliveryService {
    static async dispatch(limit = 25) {
        await this.createDueTaskReminders();
        await this.createMeetingReminders();
        const deliveries = await NotificationRepository.pendingDeliveries(limit);
        let sent = 0;
        for (const delivery of deliveries) {
            const claimed = await NotificationRepository.claimDelivery(delivery.id, delivery.attempts);
            if (!claimed.count) continue;
            try {
                if (delivery.channel === "email") await this.sendEmail(delivery);
                else if (delivery.channel === "push") await this.sendPush(delivery);
                await NotificationRepository.updateDelivery(delivery.id, { status: "sent", sentAt: new Date(), lastError: null });
                sent += 1;
            } catch (error) {
                const attempts = delivery.attempts + 1;
                await NotificationRepository.updateDelivery(delivery.id, {
                    status: attempts >= 5 ? "failed" : "pending", attempts,
                    nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** attempts) * 60_000),
                    lastError: error instanceof Error ? error.message.slice(0, 300) : "delivery_failed",
                }).catch(() => undefined);
            }
        }
        return { scanned: deliveries.length, sent };
    }

    private static async createDueTaskReminders() {
        const now = new Date();
        const tasks = await NotificationRepository.dueTasks(now, new Date(now.getTime() + 15 * 60_000));
        await Promise.all(tasks.map(async (task) => {
            if (!task.ownerId || !task.dueAt) return;
            const when = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(task.dueAt);
            await NotificationService.createSystem(task.workspaceId, task.ownerId, {
                type: "task.reminder", eventKey: `task:${task.id}:reminder:${task.dueAt.toISOString()}`,
                title: "Task due soon", description: `${task.title} · ${when}`, href: "/app",
            }).catch((error) => console.warn("[notifications] task reminder failed", error instanceof Error ? error.message : "unknown"));
        }));
        return tasks.length;
    }

    private static async createMeetingReminders() {
        const now = new Date();
        const until = new Date(now.getTime() + 15 * 60_000);
        const connections = await IntegrationConnectionRepository.listAllForCategory("calendar");
        await Promise.all(connections.map(async (connection) => {
            const membership = connection.user.memberships.find((item) => item.workspaceId === connection.workspaceId);
            if (!membership || (connection.provider !== "google" && connection.provider !== "microsoft365")) return;
            const tenant = { userId: connection.userId, email: connection.user.email, workspaceId: connection.workspaceId, role: membership.role };
            try {
                const events = await CalendarIntegrationService.listEvents(tenant, connection.provider, {
                    calendarId: "primary", from: now.toISOString(), to: until.toISOString(), limit: 250,
                });
                const members = await NotificationRepository.workspaceMembers(connection.workspaceId);
                const byEmail = new Map(members.map((member) => [member.email.toLowerCase(), member.id]));
                for (const event of events) {
                    const recipients = new Set([connection.userId, ...event.attendees.map((attendee) => byEmail.get(attendee.email.toLowerCase())).filter((id): id is string => Boolean(id))]);
                    const meetingLink = event.meetingUrl ? ` · Meeting link: ${event.meetingUrl}` : "";
                    const when = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(event.start));
                    await Promise.all(Array.from(recipients).map((recipientId) => NotificationService.createSystem(connection.workspaceId, recipientId, {
                        type: "meeting.reminder", eventKey: `meeting:${connection.provider}:${event.id}:reminder:${event.start}:${recipientId}`,
                        title: "Meeting starts soon", description: `${event.title} · ${when}${meetingLink}`.slice(0, 500),
                        href: `/app/meetings?meetingUrl=${encodeURIComponent(event.meetingUrl ?? "")}&title=${encodeURIComponent(event.title)}`,
                    }).catch((error) => console.warn("[notifications] meeting reminder failed", error instanceof Error ? error.message : "unknown"))));
                }
            } catch (error) {
                console.warn("[notifications] calendar reminder scan failed", { provider: connection.provider, error: error instanceof Error ? error.message : "unknown" });
            }
        }));
    }

    private static async sendEmail(delivery: any) {
        const host = env("SMTP_HOST");
        const from = env("NOTIFICATION_FROM");
        if (!host || !from) throw new Error("email_not_configured");
        const port = Number(env("SMTP_PORT") || 587);
        const transport = nodemailer.createTransport({ host, port, secure: port === 465,
            auth: env("SMTP_USER") ? { user: env("SMTP_USER"), pass: env("SMTP_PASSWORD") } : undefined });
        const n = delivery.notification;
        await transport.sendMail({ from, to: n.recipient.email, subject: n.title,
            text: `${n.description ?? n.title}${n.href ? `\n\nOpen: ${env("APP_URL")}${n.href}` : ""}` });
    }

    private static async sendPush(delivery: any) {
        const publicKey = env("VAPID_PUBLIC_KEY"), privateKey = env("VAPID_PRIVATE_KEY"), subject = env("VAPID_SUBJECT");
        const encryptionKey = env("INTEGRATIONS_ENCRYPTION_KEY");
        if (!publicKey || !privateKey || !subject || !encryptionKey) throw new Error("web_push_not_configured");
        setVapidDetails(subject, publicKey, privateKey);
        const n = delivery.notification;
        const workspaceId = n.workspaceId;
        const subscriptions = await NotificationRepository.pushSubscriptions(workspaceId, n.recipientId);
        for (const sub of subscriptions) {
            const subscription = { endpoint: sub.endpoint, keys: {
                p256dh: decryptSecret(sub.p256dhEnc, encryptionKey), auth: decryptSecret(sub.authEnc, encryptionKey),
            } };
            try { await sendNotification(subscription, JSON.stringify({ title: n.title, body: n.description ?? "", url: n.href ?? "/app" })); }
            catch (error: any) {
                if (error?.statusCode === 404 || error?.statusCode === 410) await NotificationRepository.deletePushSubscription(workspaceId, n.recipientId, sub.endpoint);
                else throw error;
            }
        }
    }
}
