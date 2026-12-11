import type { TenantContext } from "@/lib/auth/tenant";
import { NotFoundError } from "@/lib/http/errors";
import type { CreateNotificationInput, NotificationDTO, NotificationType } from "@/models/notification";
import { NotificationRepository, type NotificationPreferences } from "@/repositories/notification.repository";
import { broadcastNotification } from "@/lib/notifications/realtime";

export class NotificationService {
    static async create(tenant: TenantContext, input: CreateNotificationInput): Promise<NotificationDTO | null> {
        const recipient = await NotificationRepository.recipient(tenant.workspaceId, input.recipientId);
        if (!recipient) throw new NotFoundError("Notification recipient is not in this workspace.");
        const category = NotificationRepository.preferenceFor(input.type as NotificationType);
        if (!recipient.preferences[category]) return null;
        const created = await NotificationRepository.createIfAbsent(tenant.workspaceId, tenant.userId, input);
        if (created) void broadcastNotification(recipient.supabaseUserId, created);
        return created;
    }

    /** Trusted server workers use this path after selecting recipients from the database. */
    static async createSystem(workspaceId: string, recipientId: string, input: Omit<CreateNotificationInput, "recipientId">) {
        const recipient = await NotificationRepository.recipient(workspaceId, recipientId);
        if (!recipient) return null;
        if (!recipient.preferences[NotificationRepository.preferenceFor(input.type as NotificationType)]) return null;
        const created = await NotificationRepository.createIfAbsent(workspaceId, null, { ...input, recipientId });
        if (created) void broadcastNotification(recipient.supabaseUserId, created);
        return created;
    }

    static list(tenant: TenantContext, options = { unreadOnly: false, limit: 30 }) {
        return NotificationRepository.list(tenant.workspaceId, tenant.userId, options);
    }

    static async markRead(tenant: TenantContext, id: string, read: boolean) {
        const result = await NotificationRepository.markRead(tenant.workspaceId, tenant.userId, id, read);
        if (!result.count) throw new NotFoundError("Notification not found.");
        return this.list(tenant);
    }

    static async markAllRead(tenant: TenantContext) {
        await NotificationRepository.markAllRead(tenant.workspaceId, tenant.userId);
        return this.list(tenant);
    }

    static async delete(tenant: TenantContext, id: string) {
        const result = await NotificationRepository.delete(tenant.workspaceId, tenant.userId, id);
        if (!result.count) throw new NotFoundError("Notification not found.");
        return this.list(tenant);
    }
    static async clearAll(tenant: TenantContext) {
        await NotificationRepository.clearAll(tenant.workspaceId, tenant.userId);
        return this.list(tenant);
    }
}

export function notificationPreferenceAllows(preferences: NotificationPreferences, type: NotificationType) {
    return preferences[NotificationRepository.preferenceFor(type)];
}
