import { SequenceRepository } from '@/repositories/sequence.repository';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';
import { GmailIntegrationService } from '@/services/gmail-integration.service';
import { OutlookIntegrationService } from '@/services/outlook-integration.service';
import { hasPermission, Role } from '@/lib/rbac/authorize';
import { renderStep } from '@/lib/sequences/workflow';
import { NotificationService } from '@/services/notification.service';

export class SequenceDispatchService {
  static async dispatch() {
    if (!sequenceDispatcherEnabled()) return { processed: 0, enabled: false };
    // One reservation per invocation bounds provider work. Schedule once a minute.
    const claim = await SequenceRepository.claim();
    if (!claim) return { processed: 0, enabled: true };
    const { sequence, recipient } = claim;
    const tenant = await SequenceRepository.ownerTenant(sequence);
    if (!tenant || !hasPermission(tenant.role, Role.SALES_REP)) {
      await SequenceRepository.finish(
        claim,
        'review',
        'Sequence owner no longer has permission to send'
      );
      return { processed: 1, enabled: true };
    }
    let message: { subject: string; body: string };
    try {
      const sender = await SequenceService.sender(tenant, sequence.config.provider);
      if (
        sender.id !== sequence.config.connectionId ||
        sender.accountEmail?.toLowerCase() !== sequence.config.senderEmail?.toLowerCase()
      ) {
        await SequenceRepository.finish(
          claim,
          'review',
          'Connected sender changed after launch. Duplicate this sequence to use the new account.'
        );
        return { processed: 1, enabled: true };
      }
      message = renderStep(
        sequence.config.steps[recipient.stepIndex],
        recipient.data,
        sequence.config.eventName
      );
      const incoming =
        sequence.config.provider === 'gmail'
          ? await GmailIntegrationService.hasIncomingSince(
              tenant,
              recipient.data.email,
              new Date(recipient.startedAt)
            )
          : await OutlookIntegrationService.hasIncomingSince(
              tenant,
              sequence.config.provider,
              recipient.data.email,
              new Date(recipient.startedAt)
            );
      if (incoming) {
        await SequenceRepository.finish(
          claim,
          'replied',
          'Incoming mail detected from this recipient; further follow-ups stopped.'
        );
        await NotificationService.createSystem(sequence.workspaceId, sequence.config.ownerId, {
          type: 'message.new',
          eventKey: `sequence-response:${recipient.id}`,
          title: 'Sequence follow-up stopped',
          description: `Incoming mail from ${recipient.data.email}. Further emails in ${sequence.name} have stopped.`,
          href: '/app/sequences',
        }).catch(() => undefined);
        return { processed: 1, enabled: true };
      }
    } catch {
      await SequenceRepository.finish(
        claim,
        claim.tries < 3 ? 'retry' : 'review',
        'Could not verify the mailbox, recipient, or reply status. No email was sent.'
      );
      return { processed: 1, enabled: true };
    }
    if (!(await SequenceRepository.markSending(claim))) {
      await SequenceRepository.finish(
        claim,
        'retry',
        'Sequence paused or recipient stopped before sending'
      );
      return { processed: 1, enabled: true };
    }
    try {
      await SequenceService.send(tenant, sequence.config.provider, recipient.data.email, message);
    } catch (error) {
      // Only an explicit rate-limit rejection is safe to retry after invoking send.
      const code = (error as { code?: string })?.code;
      await SequenceRepository.finish(
        claim,
        code === 'rate_limited' && claim.tries < 3 ? 'retry' : 'review',
        code === 'rate_limited'
          ? 'Provider rate limit; send deferred'
          : "Send result is uncertain. Check the sender's Sent folder. This email will not be retried automatically."
      );
      return { processed: 1, enabled: true };
    }
    // A database failure here must leave the reservation for review, never resend.
    await SequenceRepository.finish(
      claim,
      'accepted',
      'Accepted by the email provider; delivery is not confirmed.'
    );
    return { processed: 1, enabled: true };
  }
}
