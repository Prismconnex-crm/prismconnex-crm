import { z } from 'zod';
import type { TenantContext } from '@/lib/auth/tenant';
import { authorize, Role } from '@/lib/rbac/authorize';
import { BadRequestError } from '@/lib/http/errors';
import { unsubscribeConfigured } from '@/lib/sequences/unsubscribe';
import { SequenceInsightsRepository, type HeartbeatRow } from '@/repositories/sequence-insights.repository';
import { SequenceProspectsRepository } from '@/repositories/sequence-prospects.repository';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';
import { HEARTBEAT } from '@/services/sequence-dispatch.service';

export const OverviewQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
  status: z.enum(['all', 'draft', 'active', 'paused', 'completed', 'archived']).default('all'),
  sort: z.enum(['updated', 'created', 'name', 'enrolled', 'sent', 'replies']).default('updated'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(10),
});

export type SchedulerHealth = {
  status: 'disabled' | 'healthy' | 'delayed' | 'failing' | 'never' | 'unknown';
  message: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  overdue: number;
};

const STALE_MS = 5 * 60_000;

/** Pure: turns the heartbeat and the backlog into one status the UI can act on. */
export function schedulerHealth(enabled: boolean, beat: HeartbeatRow | null | 'missing', backlog: { overdue: number }, now = new Date()): SchedulerHealth {
  const base = { lastSuccessAt: null as string | null, lastError: null as string | null, overdue: backlog.overdue };
  if (!enabled) return { ...base, status: 'disabled', message: 'Scheduled sending is off. Set SEQUENCES_ENABLED="true" and CRON_SECRET, then run the scheduler every minute.' };
  if (beat === 'missing') {
    return backlog.overdue
      ? { ...base, status: 'delayed', message: `${backlog.overdue} step(s) are overdue. Check that the scheduler calls /api/sequences/dispatch every minute.` }
      : { ...base, status: 'unknown', message: 'Scheduler health is unavailable until the Sequence Studio v2 database update is applied.' };
  }
  if (!beat || !beat.lastStartedAt) {
    return { ...base, status: backlog.overdue ? 'delayed' : 'never', message: 'The scheduler has not run yet. Start it (locally: npm run cron:dispatch).' };
  }
  const success = beat.lastSuccessAt ? new Date(beat.lastSuccessAt) : null;
  const finished = beat.lastFinishedAt ? new Date(beat.lastFinishedAt) : null;
  const withTimes = { ...base, lastSuccessAt: success?.toISOString() ?? null, lastError: beat.lastError };
  if (beat.lastError && (!success || (finished && finished > success)))
    return { ...withTimes, status: 'failing', message: `The last scheduler run failed: ${beat.lastError}` };
  if (!success || now.getTime() - success.getTime() > STALE_MS)
    return { ...withTimes, status: 'delayed', message: 'No successful scheduler run in the last 5 minutes. Emails and tasks wait until it runs again.' };
  if (backlog.overdue > 0)
    return { ...withTimes, status: 'delayed', message: `${backlog.overdue} step(s) are overdue; the scheduler is catching up.` };
  return { ...withTimes, status: 'healthy', message: 'The scheduler is running.' };
}

const rate = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export class SequenceInsightsService {
  static async overview(tenant: TenantContext, input: unknown) {
    authorize(tenant, Role.VIEWER);
    const parsed = OverviewQuerySchema.safeParse(input);
    if (!parsed.success) throw new BadRequestError('Invalid list filters');
    const query = parsed.data;
    const enabled = sequenceDispatcherEnabled();
    const [list, metrics, backlog, beat, senders] = await Promise.all([
      SequenceInsightsRepository.list(tenant.workspaceId, query),
      SequenceInsightsRepository.metrics(tenant.workspaceId),
      SequenceInsightsRepository.backlog(tenant.workspaceId),
      SequenceInsightsRepository.heartbeat(HEARTBEAT),
      SequenceService.senders(tenant),
    ]);
    const r = metrics.recipients ?? { enrolled: 0, replied: 0, bounced: 0, meetings: 0, unsubscribed: 0, emailed: 0, completed: 0, ended: 0 };
    const s = metrics.byStatus;
    return {
      metrics: {
        total: Object.values(s).reduce((a, b) => a + b, 0) - (s.archived ?? 0),
        active: s.active ?? 0, draft: s.draft ?? 0, paused: s.paused ?? 0, completed: s.completed ?? 0, archived: s.archived ?? 0,
        enrolled: r.enrolled, emailed: r.emailed,
        emailsSent: metrics.sends?.sent ?? 0, uncertainSends: metrics.sends?.uncertain ?? 0,
        replies: r.replied, replyRate: rate(r.replied, r.emailed),
        bounces: r.bounced, bounceRate: rate(r.bounced, r.emailed),
        meetings: r.meetings, unsubscribes: r.unsubscribed,
        completionRate: rate(r.completed, r.ended),
      },
      sequences: list.rows, total: list.total, page: query.page, pageSize: query.pageSize,
      scheduler: schedulerHealth(enabled, beat, backlog),
      senders, userId: tenant.userId, role: tenant.role, dispatcherEnabled: enabled,
      aiAvailable: Boolean(process.env.ANTHROPIC_API_KEY), unsubscribeConfigured: unsubscribeConfigured(),
    };
  }

  /** Upcoming Find Shows events for event-based sequences. `exact` is false when only the month is known. */
  static async events(tenant: TenantContext, q: string) {
    authorize(tenant, Role.VIEWER);
    const { findShowEvents } = await import('@/lib/find-shows/catalog');
    const today = new Date().toISOString().slice(0, 10);
    const needle = q.trim().toLowerCase();
    return findShowEvents
      .filter((e) => e.startDate && e.startDate >= today && (!needle || `${e.name} ${e.city} ${e.country}`.toLowerCase().includes(needle)))
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .slice(0, 25)
      .map((e) => ({
        slug: e.slug, name: e.name, startDate: e.startDate, endDate: e.endDate, city: e.city, country: e.country, displayDate: e.displayDate,
        exact: /^\d{2}\s/.test(e.displayDate) && !e.displayDate.includes('TBC'),
      }));
  }

  static async eventContacts(tenant: TenantContext, input: { slug: string; jobTitle?: string; country?: string; industry?: string }) {
    authorize(tenant, Role.SALES_REP);
    if (!input.slug) throw new BadRequestError('Choose an event');
    return SequenceProspectsRepository.eventContacts(input.slug, input);
  }

  static async companyContacts(tenant: TenantContext, q: string) {
    authorize(tenant, Role.SALES_REP);
    return SequenceProspectsRepository.companyContacts(tenant.workspaceId, { q });
  }
}
