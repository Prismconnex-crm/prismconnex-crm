import { prisma } from "@/lib/db/prisma";
import type { NotificationEventInput, NotificationDTO } from "@/models/notification";
import type { NotificationType } from "@/models/notification";

export type NotificationPreferences = {
    notifyEmail: boolean; notifyPush: boolean; notifyNewLead: boolean;
    notifyTask: boolean; notifySystem: boolean; notifyMeeting: boolean; notifyMessage: boolean;
};

export type NotificationRecipient = {
    id: string; email: string; supabaseUserId: string | null; preferences: NotificationPreferences;
};

function isUniqueViolation(error: unknown) {
    return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002");
}

function eventPreference(type: NotificationType): keyof NotificationPreferences {
    if (type.startsWith("lead.")) return "notifyNewLead";
    if (type.startsWith("message.")) return "notifyMessage";
    if (type.startsWith("task.")) return "notifyTask";
    if (type.startsWith("meeting.")) return "notifyMeeting";
    return "notifySystem";
}

export class NotificationRepository {
    /** Automation delivery authorizes inside its insert transaction. The membership
     * lock prevents a concurrent removal between authorization and commit. */
    static async createAutomationNotification(workspaceId: string, input: NotificationEventInput): Promise<
        { status: 'skipped' | 'duplicate' } | { status: 'created'; notification: NotificationDTO; supabaseUserId: string | null }
    > {
        try {
            return await prisma.$transaction(async (tx) => {
                const membership = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Membership" WHERE "workspaceId"=${workspaceId} AND "userId"=${input.recipientId} FOR SHARE`;
                if (!membership.length) return { status: 'skipped' as const };
                const user = await tx.user.findUnique({ where: { id: input.recipientId }, select: { supabaseUserId: true } });
                if (!user) return { status: 'skipped' as const };
                if (user.supabaseUserId) {
                    await tx.$queryRaw`SELECT id FROM profiles WHERE id=${user.supabaseUserId}::uuid FOR SHARE`;
                    const preferences = await tx.profile.findUnique({ where: { id: user.supabaseUserId }, select: { notifyNewLead: true, notifyTask: true, notifySystem: true, notifyMeeting: true, notifyMessage: true } });
                    const category = eventPreference(input.type) as 'notifyNewLead' | 'notifyTask' | 'notifySystem' | 'notifyMeeting' | 'notifyMessage';
                    if (preferences && !preferences[category]) return { status: 'skipped' as const };
                }
                // Deliberately no NotificationDelivery rows: these actions are in-app only.
                const row = await tx.notification.create({ data: { workspaceId, recipientId: input.recipientId, actorId: null, type: input.type, eventKey: input.eventKey, title: input.title, description: input.description ?? null, href: input.href ?? null } });
                return { status: 'created' as const, supabaseUserId: user.supabaseUserId, notification: { id: row.id, type: row.type as NotificationType, title: row.title, description: row.description, href: row.href, readAt: null, createdAt: row.createdAt.toISOString() } };
            });
        } catch (error) {
            if (isUniqueViolation(error)) return { status: 'duplicate' };
            throw error;
        }
    }

    static async recipient(workspaceId: string, userId: string): Promise<NotificationRecipient | null> {
        const user = await prisma.user.findFirst({
            where: { id: userId, memberships: { some: { workspaceId } } },
            select: { id: true, email: true, supabaseUserId: true },
        });
        if (!user) return null;
        const profile = user.supabaseUserId ? await prisma.profile.findUnique({
            where: { id: user.supabaseUserId },
            select: { notifyEmail: true, notifyPush: true, notifyNewLead: true, notifyTask: true, notifySystem: true, notifyMeeting: true, notifyMessage: true },
        }) : null;
        return {
            ...user,
            preferences: profile ?? { notifyEmail: true, notifyPush: true, notifyNewLead: true, notifyTask: true, notifySystem: true, notifyMeeting: true, notifyMessage: true },
        };
    }

    static async createIfAbsent(workspaceId: string, actorId: string | null, input: NotificationEventInput, options: { inAppOnly?: boolean } = {}): Promise<NotificationDTO | null> {
        try {
            const recipient = await this.recipient(workspaceId, input.recipientId);
            const channels: string[] = [];
            if (!options.inAppOnly && recipient?.preferences.notifyEmail && process.env.SMTP_HOST) channels.push("email");
            if (!options.inAppOnly && recipient?.preferences.notifyPush) {
                const subscriptions = await prisma.pushSubscription.count({ where: { workspaceId, userId: input.recipientId } });
                if (subscriptions) channels.push("push");
            }
            const row = await prisma.$transaction(async (tx) => {
                const notification = await tx.notification.create({
                    data: {
                        workspaceId, recipientId: input.recipientId, actorId,
                        type: input.type, eventKey: input.eventKey, title: input.title,
                        description: input.description ?? null, href: input.href ?? null,
                    },
                });
                if (channels.length) await tx.notificationDelivery.createMany({
                    data: channels.map((channel) => ({ notificationId: notification.id, channel })),
                    skipDuplicates: true,
                });
                return notification;
            });
            return { id: row.id, type: row.type as NotificationType, title: row.title, description: row.description, href: row.href, readAt: null, createdAt: row.createdAt.toISOString() };
        } catch (error) {
            if (isUniqueViolation(error)) return null;
            throw error;
        }
    }

    static async list(workspaceId: string, recipientId: string, options: { unreadOnly: boolean; limit: number }) {
        const where = { workspaceId, recipientId, deletedAt: null, ...(options.unreadOnly ? { readAt: null } : {}) };
        const [rows, unreadCount] = await Promise.all([
            prisma.notification.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: options.limit }),
            prisma.notification.count({ where: { workspaceId, recipientId, readAt: null, deletedAt: null } }),
        ]);
        return {
            notifications: rows.map((row) => ({ id: row.id, type: row.type as NotificationType, title: row.title, description: row.description, href: row.href, readAt: row.readAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString() })),
            unreadCount,
        };
    }

    static markRead(workspaceId: string, recipientId: string, id: string, read: boolean) {
        return prisma.notification.updateMany({
            where: { id, workspaceId, recipientId, deletedAt: null },
            data: { readAt: read ? new Date() : null },
        });
    }

    static markAllRead(workspaceId: string, recipientId: string) {
        return prisma.notification.updateMany({
            where: { workspaceId, recipientId, deletedAt: null, readAt: null },
            data: { readAt: new Date() },
        });
    }

    static delete(workspaceId: string, recipientId: string, id: string) {
        return prisma.notification.updateMany({
            where: { id, workspaceId, recipientId, deletedAt: null },
            data: { deletedAt: new Date() },
        });
    }
    static clearAll(workspaceId: string, recipientId: string) {
        return prisma.notification.updateMany({
            where: { workspaceId, recipientId, deletedAt: null },
            data: { deletedAt: new Date() },
        });
    }

    static async savePushSubscription(input: { workspaceId: string; userId: string; endpoint: string; p256dhEnc: string; authEnc: string; expiresAt: Date | null }) {
        const existing = await prisma.pushSubscription.findUnique({ where: { endpoint: input.endpoint } });
        if (existing && (existing.workspaceId !== input.workspaceId || existing.userId !== input.userId)) {
            throw new Error("push_subscription_in_use");
        }
        return prisma.pushSubscription.upsert({
            where: { endpoint: input.endpoint },
            create: input,
            update: { p256dhEnc: input.p256dhEnc, authEnc: input.authEnc, expiresAt: input.expiresAt, updatedAt: new Date() },
        });
    }

    static deletePushSubscription(workspaceId: string, userId: string, endpoint: string) {
        return prisma.pushSubscription.deleteMany({ where: { workspaceId, userId, endpoint } });
    }

    static async pendingDeliveries(limit = 25) {
        return prisma.notificationDelivery.findMany({
            where: { nextAttemptAt: { lte: new Date() }, OR: [
                { status: "pending" },
                { status: "processing", updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
            ] },
            include: { notification: { include: { recipient: { select: { id: true, email: true } } } } },
            orderBy: { createdAt: "asc" }, take: limit,
        });
    }

    static async pushSubscriptions(workspaceId: string, userId: string) {
        return prisma.pushSubscription.findMany({ where: { workspaceId, userId } });
    }

    static updateDelivery(id: string, data: { status: string; attempts?: number; nextAttemptAt?: Date; sentAt?: Date; lastError?: string | null }) {
        return prisma.notificationDelivery.update({ where: { id }, data });
    }

    static async claimDelivery(id: string, attempts: number) {
        return prisma.notificationDelivery.updateMany({ where: { id, attempts, OR: [
            { status: "pending" },
            { status: "processing", updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
        ] }, data: { status: "processing" } });
    }

    static preferenceFor(type: NotificationType) { return eventPreference(type); }

    static async dueTasks(now: Date, until: Date) {
        return prisma.task.findMany({ where: { dueAt: { gte: new Date(now.getTime() - 15 * 60_000), lte: until }, completed: false, ownerId: { not: null } },
            select: { id: true, title: true, dueAt: true, ownerId: true, workspaceId: true } });
    }

    static async workspaceMembers(workspaceId: string) {
        return prisma.user.findMany({ where: { memberships: { some: { workspaceId } } }, select: { id: true, email: true } });
    }
}
