import { z } from 'zod';
import type { TenantContext } from '@/lib/auth/tenant';
import { authorize, Role } from '@/lib/rbac/authorize';
import { BadRequestError } from '@/lib/http/errors';
import { buildOnboarding, helpCenter, type HelpFacts, type TrackedSequence } from '@/lib/sequences/onboarding';
import { SequenceOnboardingRepository as Repo, type OwnedGraphSequence } from '@/repositories/sequence-onboarding.repository';
import { SequenceInsightsRepository } from '@/repositories/sequence-insights.repository';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';
import { SequenceGraphService } from '@/services/sequence-graph.service';
import { schedulerHealth } from '@/services/sequence-insights.service';
import { HEARTBEAT } from '@/services/sequence-dispatch.service';

export const OnboardingActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('select'), sequenceId: z.string().min(1).max(64) }),
  z.object({ action: z.literal('activity_reviewed'), sequenceId: z.string().min(1).max(64) }),
]);

/** The guide follows one sequence: the one the user last chose, else their most recently updated one. */
export function pickTracked(owned: OwnedGraphSequence[]): OwnedGraphSequence | null {
  const candidates = owned.filter((s) => s.status !== 'archived');
  const chosen = candidates.filter((s) => s.config.onboarding?.selectedAt)
    .sort((a, b) => (b.config.onboarding!.selectedAt! > a.config.onboarding!.selectedAt! ? 1 : -1))[0];
  return chosen ?? candidates[0] ?? null;
}

export class SequenceOnboardingService {
  /** Getting-started progress and the help center, from live state. Read-only. */
  static async status(tenant: TenantContext) {
    authorize(tenant, Role.VIEWER);
    const enabled = sequenceDispatcherEnabled();
    const [owned, senders, beat, backlog, review, autoPaused, stalled, failures] = await Promise.all([
      Repo.ownedGraph(tenant.workspaceId, tenant.userId),
      SequenceService.senders(tenant),
      SequenceInsightsRepository.heartbeat(HEARTBEAT),
      SequenceInsightsRepository.backlog(tenant.workspaceId),
      Repo.reviewCounts(tenant.workspaceId, tenant.userId),
      Repo.autoPaused(tenant.workspaceId, tenant.userId),
      Repo.stalled(tenant.workspaceId, tenant.userId),
      Repo.recentFailures(tenant.workspaceId, tenant.userId),
    ]);
    const scheduler = schedulerHealth(enabled, beat, backlog);
    const pick = pickTracked(owned);
    const tracked = pick ? await this.trackedFacts(tenant.workspaceId, pick) : null;
    const facts: HelpFacts = {
      senders, dispatcherEnabled: enabled, scheduler, tracked,
      candidates: owned.filter((s) => s.status !== 'archived').map((s) => ({ id: s.id, name: s.name, status: s.status })),
      review, autoPaused, stalled, failures,
    };
    return { onboarding: buildOnboarding(facts), help: helpCenter(facts), scheduler };
  }

  /** Real recipient and execution facts for the tracked sequence. */
  static async trackedFacts(workspaceId: string, sequence: OwnedGraphSequence): Promise<TrackedSequence> {
    const live = ['active', 'paused', 'completed'].includes(sequence.status);
    const executed = live ? await Repo.executedCount(workspaceId, sequence.id) : 0;
    if (live) {
      return { id: sequence.id, name: sequence.name, status: sequence.status, config: sequence.config, executed,
        recipients: { eligible: 0, enrolled: await Repo.enrolledCount(workspaceId, sequence.id), rejected: [] } };
    }
    // Draft: who would really be enrolled at activation, using the same rules as enrollment.
    const refs = sequence.config.recipients ?? [];
    const snapshots = refs.length ? await SequenceRepository.resolveRecipients(workspaceId, refs, { dropUnavailable: true }) : [];
    const emails = snapshots.map((s) => s.email);
    const [suppressed, elsewhere] = await Promise.all([
      Repo.suppressedAmong(workspaceId, emails),
      sequence.config.settings.exclusive ? Repo.activeElsewhere(workspaceId, sequence.id, emails) : Promise.resolve(new Set<string>()),
    ]);
    const eligible = emails.filter((e) => !suppressed.has(e) && !elsewhere.has(e)).length;
    return {
      id: sequence.id, name: sequence.name, status: sequence.status, config: sequence.config, executed,
      recipients: {
        eligible, enrolled: 0,
        rejected: [
          { reason: 'missing, without a valid email address, or listed twice', count: refs.length - snapshots.length },
          { reason: 'suppressed or unsubscribed', count: suppressed.size },
          { reason: 'already in another active sequence', count: Array.from(elsewhere).filter((e) => !suppressed.has(e)).length },
        ],
      },
    };
  }

  static async act(tenant: TenantContext, input: unknown) {
    const parsed = OnboardingActionSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestError('Invalid onboarding action');
    const { action, sequenceId } = parsed.data;
    const sequence = await SequenceGraphService.owned(tenant, sequenceId);
    if (action === 'select') {
      if (sequence.status === 'archived') throw new BadRequestError('Unarchive this sequence to follow it in the guide.');
      await Repo.mark(tenant.workspaceId, sequenceId, { selectedAt: new Date().toISOString() });
      return { tracked: sequenceId };
    }
    // Recorded only after something genuinely ran, so opening an empty Activity tab proves nothing.
    if (await Repo.executedCount(tenant.workspaceId, sequenceId) === 0) throw new BadRequestError('Nothing has run in this sequence yet.');
    if (!sequence.config.onboarding?.activityReviewedAt) await Repo.mark(tenant.workspaceId, sequenceId, { activityReviewedAt: new Date().toISOString() });
    return { reviewed: true };
  }
}
