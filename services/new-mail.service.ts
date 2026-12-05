import type { TenantContext } from "@/lib/auth/tenant";
import { IntegrationConnectionRepository } from "@/repositories/integration-connection.repository";
import { NotificationRepository } from "@/repositories/notification.repository";
import { GmailIntegrationService } from "@/services/gmail-integration.service";
import { OutlookIntegrationService } from "@/services/outlook-integration.service";
import { hasMicrosoftScope } from "@/lib/integrations/calendar/providers";
import { GMAIL_READ_SCOPE } from "@/lib/integrations/gmail/oauth";
import { senderDisplayName, type MailboxSnapshot, type MailSnapshotResponse } from "@/lib/notifications/new-mail";

export class NewMailService {
    static async snapshot(tenant: TenantContext): Promise<MailSnapshotResponse> {
        const recipient = await NotificationRepository.recipient(tenant.workspaceId, tenant.userId);
        if (!recipient?.preferences.notifyMessage) return { enabled: false, mailboxes: [] };
        const results = await Promise.allSettled((["gmail", "outlook", "microsoft365"] as const).map(async (provider): Promise<MailboxSnapshot | null> => {
            const connection = await IntegrationConnectionRepository.find(tenant.workspaceId, tenant.userId, provider);
            if (!connection) return null;
            const retryableGmail = provider === "gmail" && connection.status === "error"
                && ["provider_api_failed", "rate_limited"].includes(connection.lastError ?? "");
            if (connection.status !== "connected" && !retryableGmail) return null;
            const canRead = provider === "gmail"
                ? connection.scopes.split(/\s+/).includes(GMAIL_READ_SCOPE)
                : hasMicrosoftScope(connection.scopes, "Mail.Read");
            if (!canRead) return null;
            const checkedAt = new Date().toISOString();
            const messages = provider === "gmail"
                ? (await GmailIntegrationService.listMessages(tenant, { folder: "inbox" })).messages.map((mail) => ({
                    id: mail.id, sender: senderDisplayName(mail.from), subject: mail.subject, receivedAt: mail.date,
                }))
                : (await OutlookIntegrationService.listMessages(tenant, provider, { folder: "inbox" })).messages.map((mail) => ({
                    id: mail.id, sender: mail.senderName || mail.senderAddress || "Unknown sender", subject: mail.subject, receivedAt: mail.receivedAt,
                }));
            return {
                key: `${tenant.workspaceId}/${tenant.userId}/${provider}/${connection.id}/${connection.connectedAt.toISOString()}`,
                provider, checkedAt, messages,
            };
        }));
        // One expired provider must not prevent other connected inboxes being checked.
        return { enabled: true, mailboxes: results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []) };
    }
}
