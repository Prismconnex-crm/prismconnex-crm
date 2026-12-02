import { z } from "zod";

export const NOTIFICATION_TYPES = [
    "lead.assigned", "lead.created", "message.new", "task.reminder",
    "meeting.scheduled", "meeting.updated", "meeting.cancelled", "meeting.reminder",
    "security.password_changed", "security.mfa_changed", "security.account_changed",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type NotificationDTO = {
    id: string;
    type: NotificationType;
    title: string;
    description: string | null;
    href: string | null;
    readAt: string | null;
    createdAt: string;
};

export type NotificationEventInput = {
    recipientId: string;
    type: NotificationType;
    eventKey: string;
    title: string;
    description?: string | null;
    href?: string | null;
};

export const NotificationListQuerySchema = z.object({
    unreadOnly: z.enum(["true", "false"]).optional().transform((value) => value === "true"),
    limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const UpdateNotificationSchema = z.object({ read: z.boolean() });

const internalHref = z.string().max(500).refine((value) => value.startsWith("/") && !value.startsWith("//"), "Use an internal app link");

export const CreateNotificationSchema = z.object({
    recipientId: z.string().min(1).max(100),
    type: z.enum(NOTIFICATION_TYPES),
    eventKey: z.string().min(1).max(300),
    title: z.string().trim().min(1).max(180),
    description: z.string().trim().max(500).nullable().optional(),
    href: internalHref.nullable().optional(),
});

export const PushSubscriptionSchema = z.object({
    endpoint: z.string().url().max(2048).refine((value) => {
        try {
            const url = new URL(value);
            return url.protocol === "https:" && ["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "web.push.apple.com"].includes(url.hostname);
        } catch { return false; }
    }, "Use a supported HTTPS browser push endpoint"),
    keys: z.object({ p256dh: z.string().min(20).max(500), auth: z.string().min(16).max(500) }),
    expirationTime: z.number().finite().nonnegative().nullable().optional(),
});

export type CreateNotificationInput = z.infer<typeof CreateNotificationSchema>;
