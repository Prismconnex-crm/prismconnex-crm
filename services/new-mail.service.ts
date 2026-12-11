import type { TenantContext } from "@/lib/auth/tenant";
import { createHash } from 'node:crypto';
import { ApiError } from '@/lib/http/errors';
import type { MailProvider } from '@/lib/notifications/new-mail';
import { IntegrationConnectionRepository } from "@/repositories/integration-connection.repository";
import { NotificationRepository } from "@/repositories/notification.repository";
import { GmailIntegrationService } from "@/services/gmail-integration.service";
import { OutlookIntegrationService } from "@/services/outlook-integration.service";
import { hasMicrosoftScope } from "@/lib/integrations/calendar/providers";
import { GMAIL_READ_SCOPE } from "@/lib/integrations/gmail/oauth";
import { senderDisplayName, type MailboxSnapshot, type MailSnapshotResponse } from "@/lib/notifications/new-mail";

export class NewMailService {
    static async snapshot(tenant: TenantContext, onlyProvider?: MailProvider): Promise<MailSnapshotResponse> {
        const recipient = await NotificationRepository.recipient(tenant.workspaceId, tenant.userId);
        if (!recipient?.preferences.notifyMessage) return { enabled: false, mailboxes: [] };
        const results = await Promise.allSettled((["gmail", "outlook", "microsoft365"] as const).filter(provider => !onlyProvider || provider === onlyProvider).map(async (provider): Promise<MailboxSnapshot | null> => {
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
    static async record(tenant: TenantContext, provider: MailProvider, ids: string[]) {
        const snapshot = await this.snapshot(tenant, provider);
        if (!snapshot.enabled) return { created: 0 };
        const mailbox = snapshot.mailboxes[0];
        if (!mailbox) throw new ApiError('Mailbox notifications are temporarily unavailable.', 503);
        let created = 0;
        for (const id of Array.from(new Set(ids))) {
            let mail = mailbox.messages.find(item => item.id === id);
            if (!mail) {
                try {
                    if (provider === 'gmail') {
                        const item = await GmailIntegrationService.getMessageSummary(tenant, id);
                        mail = { id: item.id, sender: senderDisplayName(item.from), subject: item.subject, receivedAt: item.date };
                    } else {
                        const item = await OutlookIntegrationService.getMessageSummary(tenant, provider, id);
                        mail = { id: item.id, sender: item.senderName || item.senderAddress || 'Unknown sender', subject: item.subject, receivedAt: item.receivedAt };
                    }
                } catch (error) {
                    if ((error as {code?:string}).code === 'not_found') continue; // Deleted at the provider, not a lost page.
                    throw new ApiError('Could not save this mail notification. It will be retried.', 503);
                }
            }
            const identity = mailbox.key.split('/').slice(0, -1).join('/');
            const eventKey = 'incoming-mail:' + createHash('sha256').update(`${identity}/${mail.id}`).digest('hex');
            const notification = await NotificationRepository.createIfAbsent(tenant.workspaceId, null, {
                recipientId: tenant.userId, type: 'message.new', eventKey,
                title: `You received mail from ${mail.sender}`.slice(0, 180),
                description: mail.subject.slice(0, 500) || '(No subject)',
                href: provider === 'gmail' ? '/app/gmail' : `/app/outlook?provider=${provider}`,
            }, { inAppOnly: true }); // Avoid email-notification feedback loops.
            if (notification) created++;
        }
        return { created };
    }
}
