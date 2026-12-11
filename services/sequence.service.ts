import type { TenantContext } from '@/lib/auth/tenant';
import { authorize, Role } from '@/lib/rbac/authorize';
import { BadRequestError, ForbiddenError } from '@/lib/http/errors';
import {
  SequenceDraftSchema,
  type SequenceConfig,
  type SequenceProvider,
  type SequenceRecord,
  type SenderOption,
} from '@/models/sequence';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { IntegrationConnectionRepository } from '@/repositories/integration-connection.repository';
import { hasMicrosoftScope } from '@/lib/integrations/calendar/providers';
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE } from '@/lib/integrations/gmail/oauth';
import { GmailIntegrationService } from '@/services/gmail-integration.service';
import { OutlookIntegrationService } from '@/services/outlook-integration.service';
import { renderStep } from '@/lib/sequences/workflow';

export function sequenceDispatcherEnabled() {
  return process.env.SEQUENCES_ENABLED === 'true' && Boolean(process.env.CRON_SECRET?.trim());
}
export class SequenceService {
  static async sender(tenant: TenantContext, provider: SequenceProvider) {
    const row = await IntegrationConnectionRepository.find(
      tenant.workspaceId,
      tenant.userId,
      provider
    );
    const scopes = row?.scopes ?? '';
    const recoverable =
      provider === 'gmail' &&
      row?.status === 'error' &&
      ['provider_api_failed', 'rate_limited'].includes(row.lastError ?? '');
    const ready =
      (row?.status === 'connected' || recoverable) &&
      Boolean(row?.accountEmail) &&
      (provider === 'gmail'
        ? [GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE].every((s) => scopes.split(/\s+/).includes(s))
        : ['Mail.Read', 'Mail.Send'].every((s) => hasMicrosoftScope(scopes, s)));
    if (!ready || !row)
      throw new BadRequestError(
        'Connect this mailbox in Integrations and grant both read and send access.'
      );
    return row;
  }
  static async senders(tenant: TenantContext): Promise<SenderOption[]> {
    return Promise.all(
      (['gmail', 'outlook', 'microsoft365'] as const).map(async (provider) => {
        const row = await IntegrationConnectionRepository.find(
          tenant.workspaceId,
          tenant.userId,
          provider
        );
        let ready = false;
        try {
          await this.sender(tenant, provider);
          ready = true;
        } catch {
          /* Unavailable connections remain visible. */
        }
        return { provider, email: row?.accountEmail ?? 'Not connected', ready };
      })
    );
  }
  static async owned(tenant: TenantContext, id: string) {
    authorize(tenant, Role.SALES_REP);
    const sequence = await SequenceRepository.get(tenant.workspaceId, id);
    if (sequence.config.ownerId !== tenant.userId)
      throw new ForbiddenError('Only the sequence owner can send or change this sequence.');
    return sequence;
  }
  static async save(tenant: TenantContext, input: unknown, id?: string) {
    authorize(tenant, Role.SALES_REP);
    const parsed = SequenceDraftSchema.safeParse(input);
    if (!parsed.success)
      throw new BadRequestError(parsed.error.issues.map((i) => i.message).join('; '));
    if (id && (await this.owned(tenant, id)).status !== 'draft')
      throw new BadRequestError(
        'Only drafts can be edited. Duplicate this sequence to make changes.'
      );
    await SequenceRepository.resolveRecipients(tenant.workspaceId, parsed.data.recipients);
    return SequenceRepository.save(tenant, { ...parsed.data, ownerId: tenant.userId }, id);
  }
  static async preview(tenant: TenantContext, sequence: SequenceRecord) {
    const recipients =
      sequence.status === 'draft'
        ? await SequenceRepository.resolveRecipients(tenant.workspaceId, sequence.config.recipients)
        : (await SequenceRepository.detail(tenant.workspaceId, sequence.id)).recipients.map(
            (r) => r.data
          );
    try {
      return recipients.map((recipient) => ({
        recipient,
        steps: sequence.config.steps.map((step) =>
          renderStep(step, recipient, sequence.config.eventName)
        ),
      }));
    } catch (error) {
      throw new BadRequestError(
        error instanceof Error ? error.message : 'Could not personalize this message'
      );
    }
  }
  static async action(
    tenant: TenantContext,
    id: string,
    action: string,
    recipientId?: string,
    options: { previewIndex?: number } = {}
  ) {
    const sequence = await this.owned(tenant, id);
    if (action === 'preview') return this.preview(tenant, sequence);
    if (action === 'duplicate') {
      // CRM records deleted (or emptied) since launch must not block the copy.
      const available = await SequenceRepository.resolveRecipients(
        tenant.workspaceId,
        sequence.config.recipients,
        { dropUnavailable: true }
      );
      return this.save(tenant, {
        ...sequence.config,
        name: `${sequence.name.slice(0, 110)} (copy)`,
        recipients: available.map((r) => ({ kind: r.kind, id: r.sourceId })),
      });
    }
    if (action === 'stop' || action === 'suppress') {
      if (!recipientId) throw new BadRequestError('Select a recipient');
      await SequenceRepository.stop(tenant, id, recipientId, action === 'suppress');
      return null;
    }
    if (action === 'pause') {
      await SequenceRepository.transition(tenant, id, 'active', 'paused');
      return null;
    }
    if (action === 'resume') {
      if (!sequenceDispatcherEnabled())
        throw new BadRequestError('The sequence dispatcher is not enabled yet.');
      await this.sender(tenant, sequence.config.provider);
      await SequenceRepository.transition(tenant, id, 'paused', 'active');
      return null;
    }
    if (!['launch', 'test'].includes(action)) throw new BadRequestError('Unknown sequence action');
    if (action === 'launch' && sequence.status !== 'draft')
      throw new BadRequestError('Only drafts can be launched');
    const preview = await this.preview(tenant, sequence);
    if (!preview.length)
      throw new BadRequestError('Select at least one CRM recipient for preview and launch');
    const sender = await this.sender(tenant, sequence.config.provider);
    if (action === 'test') {
      const chosen = preview[options.previewIndex ?? 0] ?? preview[0];
      await this.send(tenant, sequence.config.provider, tenant.email, {
        ...chosen.steps[0],
        subject: `[Test] ${chosen.steps[0].subject}`,
      });
      return null;
    }
    if (!sequenceDispatcherEnabled())
      throw new BadRequestError(
        "Configure the server's sequence dispatcher before launching. Drafts and previews are available now."
      );
    const config: SequenceConfig = {
      ...sequence.config,
      senderEmail: sender.accountEmail!,
      connectionId: sender.id,
    };
    await SequenceRepository.launch(
      tenant,
      sequence,
      config,
      preview.map((p) => p.recipient)
    );
    return null;
  }
  static send(
    tenant: TenantContext,
    provider: SequenceProvider,
    to: string,
    message: { subject: string; body: string }
  ) {
    return provider === 'gmail'
      ? GmailIntegrationService.sendMessage(tenant, { to: [to], ...message })
      : OutlookIntegrationService.sendMessage(tenant, provider, {
          to: [to],
          ...message,
          bodyType: 'text',
        });
  }
}
