import type { AutomationEvent, ReentryPolicy, Schedule, TriggerNode } from '@/models/automation';
import { evaluateConditions } from '@/lib/automation/conditions';

export const MAX_DEPTH = 3;
export const MAX_ATTEMPTS = 3;
const DAY_MS = 86_400_000;

/**
 * Idempotency key for one rule and one event; the database adds the rule id to
 * the unique constraint. `once` means a lead ever enters this rule once,
 * `cooldown` once per N-day bucket, `always` once per distinct occurrence.
 */
export function eventKeyFor(event: AutomationEvent, policy: ReentryPolicy, now: Date): string {
  const lead = `lead:${event.lead.id}`;
  if (policy.mode === 'once') return lead;
  if (policy.mode === 'cooldown') {
    const days = policy.cooldownDays ?? 1;
    return `${lead}:cd${days}:${Math.floor(now.getTime() / DAY_MS / days)}`;
  }
  return `${lead}:${event.trigger}:${event.occurrenceKey ?? event.occurredAt}`;
}

export function triggerMatches(trigger: TriggerNode, event: AutomationEvent): boolean {
  if (trigger.type !== event.trigger) return false;
  if (trigger.type === 'lead.status_changed') {
    if (trigger.config.from && event.previous?.status !== trigger.config.from) return false;
    if (trigger.config.to && event.lead.status !== trigger.config.to) return false;
  }
  if ((trigger.type === 'sequence.replied' || trigger.type === 'sequence.completed' || trigger.type === 'sequence.meeting_booked')
    && trigger.config.sequenceId && trigger.config.sequenceId !== event.sequenceId) return false;
  if (trigger.type === 'lead.score_changed' && trigger.config.threshold !== undefined) {
    const before = event.previous?.score ?? 0;
    if (!(before < trigger.config.threshold && event.lead.score >= trigger.config.threshold)) return false;
  }
  return evaluateConditions(trigger.config.conditions, event.lead, new Date(event.occurredAt));
}

/** Stops automation chains: depth cap, and no rule re-entering its own causal chain. */
export function loopBlocked(event: AutomationEvent, ruleId: string): boolean {
  const cause = event.causedBy;
  if (!cause) return false;
  return cause.depth >= MAX_DEPTH || cause.chain.includes(ruleId);
}

/** First matching wall-clock minute strictly after `after`, walking real UTC minutes (DST-safe). */
export function nextOccurrence(schedule: Schedule, after: Date): Date {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: schedule.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const days = schedule.weekdays.length ? schedule.weekdays : [0, 1, 2, 3, 4, 5, 6];
  const [hh, mm] = schedule.time.split(':').map(Number);
  const cursor = new Date(Math.floor(after.getTime() / 60_000) * 60_000 + 60_000);
  for (let i = 0; i <= 8 * 24 * 60; i++, cursor.setTime(cursor.getTime() + 60_000)) {
    const parts = formatter.formatToParts(cursor);
    const get = (type: string) => parts.find((p) => p.type === type)!.value;
    if (Number(get('hour')) !== hh || Number(get('minute')) !== mm) continue;
    if (days.includes(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')))) return new Date(cursor);
  }
  throw new Error('Schedule has no upcoming time');
}

export function retryDelayMs(attempt: number): number {
  return attempt <= 1 ? 60_000 : attempt === 2 ? 300_000 : 1_800_000;
}
