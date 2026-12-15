import { SequenceRepository } from '@/repositories/sequence.repository';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';
import { GmailIntegrationService } from '@/services/gmail-integration.service';
import { OutlookIntegrationService } from '@/services/outlook-integration.service';
import { hasPermission, Role } from '@/lib/rbac/authorize';
import { renderStep } from '@/lib/sequences/workflow';
import { NotificationService } from '@/services/notification.service';
import { SequenceGraphRunner } from '@/services/sequence-graph-runner';
import { SequenceInsightsRepository } from '@/repositories/sequence-insights.repository';

export const HEARTBEAT = 'sequences';
/** Finished recipients checked for a late reply per tick (each is one mailbox read). */
const MAX_REPLY_WATCH = 25;

export class SequenceDispatchService {
  /**
   * Drains due recipients until none is left or the time budget is spent.
   * The budget stays well under the route's maxDuration (120 s) and under the
   * one-minute schedule, so ticks rarely overlap; overlapping workers are still
   * safe because every claim is an atomic reservation.
   */
  static async dispatch(options: { budgetMs?: number; maxClaims?: number } = {}) {
    if (!sequenceDispatcherEnabled()) return { processed: 0, enabled: false };
    await SequenceInsightsRepository.beat(HEARTBEAT, { started: true });
    try {
      const result = await this.drain(options);
      await SequenceInsightsRepository.beat(HEARTBEAT, { succeeded: { processed: result.processed } });
      return result;
    } catch (error) {
      await SequenceInsightsRepository.beat(HEARTBEAT, { error: error instanceof Error ? error.message : 'Dispatcher failed' });
      throw error;
    }
  }

  private static async drain({ budgetMs = 50_000, maxClaims = 200 } = {}) {
    const started = Date.now();
    let processed = 0;
    // Linear and graph recipients take turns so neither starves the other.
    let linear = true;
    let graph = true;
    while (processed < maxClaims && (linear || graph)) {
      if (linear) {
        linear = await this.dispatchOne();
        if (linear) processed++;
      }
      if (graph && processed < maxClaims) {
        // Before the graph migration is applied this fails; linear sending carries on.
        graph = await Promise.resolve().then(() => SequenceGraphRunner.dispatchOne()).then(Boolean, () => false);
        if (graph) processed++;
      }
      if (Date.now() - started >= budgetMs) break;
    }
    // Leftover time: look for late replies from people who already finished (read-only, never sends).
    let watched = 0;
    while (watched < MAX_REPLY_WATCH && Date.now() - started < budgetMs) {
      const found = await Promise.resolve().then(() => SequenceGraphRunner.watchOne()).then(Boolean, () => false);
      if (!found) break;
      watched++;
    }
    return { processed, watched, enabled: true };
  }

  /** Claims and handles one due recipient; false when nothing is due. */
  private static async dispatchOne(): Promise<boolean> {
    const claim = await SequenceRepository.claim();
    if (!claim) return false;
    const { sequence, recipient } = claim;
    const tenant = await SequenceRepository.ownerTenant(sequence);
    if (!tenant || !hasPermission(tenant.role, Role.SALES_REP)) {
      await SequenceRepository.finish(
        claim,
        'review',
        'Sequence owner no longer has permission to send'
      );
      return true;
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
        return true;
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
        return true;
      }
    } catch {
      await SequenceRepository.finish(
        claim,
        claim.tries < 3 ? 'retry' : 'review',
        'Could not verify the mailbox, recipient, or reply status. No email was sent.'
      );
      return true;
    }
    if (!(await SequenceRepository.markSending(claim))) {
      await SequenceRepository.finish(
        claim,
        'retry',
        'Sequence paused or recipient stopped before sending'
      );
      return true;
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
      return true;
    }
    // A database failure here must leave the reservation for review, never resend.
    await SequenceRepository.finish(
      claim,
      'accepted',
      'Accepted by the email provider; delivery is not confirmed.'
    );
    return true;
  }
}
