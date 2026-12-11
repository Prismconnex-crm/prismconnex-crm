import { describe, expect, it } from 'vitest';
import type { AutomationEvent, TriggerNode } from '@/models/automation';
import { eventKeyFor, loopBlocked, nextOccurrence, retryDelayMs, triggerMatches } from '@/lib/automation/policy';
import { engineLead } from './automation-fixtures';

const event = (over: Partial<AutomationEvent> = {}): AutomationEvent => ({
  workspaceId: 'w1', trigger: 'lead.created', lead: engineLead(), occurredAt: '2026-12-11T12:00:00.000Z', ...over,
});
const trig = (type: TriggerNode['type'], config: object = {}) => ({ id: 't', type, position: { x: 0, y: 0 }, config }) as TriggerNode;

describe('eventKeyFor', () => {
  const now = new Date('2026-12-11T12:00:00.000Z');
  it('once is per lead', () => {
    expect(eventKeyFor(event(), { mode: 'once' }, now)).toBe('lead:l1');
  });
  it('cooldown buckets differ across the boundary', () => {
    const a = eventKeyFor(event(), { mode: 'cooldown', cooldownDays: 7 }, now);
    const b = eventKeyFor(event(), { mode: 'cooldown', cooldownDays: 7 }, new Date(now.getTime() + 7 * 86_400_000));
    expect(a).toMatch(/^lead:l1:cd7:\d+$/);
    expect(a).not.toBe(b);
  });
  it('always uses the occurrence', () => {
    expect(eventKeyFor(event(), { mode: 'always' }, now)).toBe('lead:l1:lead.created:2026-12-11T12:00:00.000Z');
    expect(eventKeyFor(event({ trigger: 'schedule', occurrenceKey: 'occ-1' }), { mode: 'always' }, now)).toBe('lead:l1:schedule:occ-1');
  });
});

describe('triggerMatches', () => {
  it('requires the same trigger type and entry conditions', () => {
    expect(triggerMatches(trig('lead.created'), event())).toBe(true);
    expect(triggerMatches(trig('lead.assigned'), event())).toBe(false);
    expect(triggerMatches(trig('lead.created', { conditions: { combinator: 'and', rules: [{ field: 'score', operator: 'gt', value: 90 }] } }), event())).toBe(false);
  });
  it('filters status from/to', () => {
    const e = event({ trigger: 'lead.status_changed', lead: engineLead({ status: 'QUALIFIED' }), previous: { status: 'CONTACTED' } });
    expect(triggerMatches(trig('lead.status_changed', { to: 'QUALIFIED' }), e)).toBe(true);
    expect(triggerMatches(trig('lead.status_changed', { from: 'NEW' }), e)).toBe(false);
  });
  it('a score threshold fires only when crossed upward', () => {
    const t = trig('lead.score_changed', { threshold: 50 });
    expect(triggerMatches(t, event({ trigger: 'lead.score_changed', lead: engineLead({ score: 55 }), previous: { score: 40 } }))).toBe(true);
    expect(triggerMatches(t, event({ trigger: 'lead.score_changed', lead: engineLead({ score: 70 }), previous: { score: 60 } }))).toBe(false);
  });
});

describe('loopBlocked', () => {
  it('blocks a chain containing the rule and depth 3', () => {
    expect(loopBlocked(event(), 'r1')).toBe(false);
    expect(loopBlocked(event({ causedBy: { executionId: 'x', ruleId: 'r2', chain: ['r1', 'r2'], depth: 2 } }), 'r1')).toBe(true);
    expect(loopBlocked(event({ causedBy: { executionId: 'x', ruleId: 'r2', chain: ['r2'], depth: 3 } }), 'r9')).toBe(true);
    expect(loopBlocked(event({ causedBy: { executionId: 'x', ruleId: 'r2', chain: ['r2'], depth: 1 } }), 'r9')).toBe(false);
  });
});

describe('nextOccurrence', () => {
  it('daily 09:00 Asia/Kolkata after 10:00 IST is the next day 03:30Z', () => {
    const after = new Date('2026-12-11T04:30:00.000Z'); // 10:00 IST
    expect(nextOccurrence({ frequency: 'daily', time: '09:00', weekdays: [], timezone: 'Asia/Kolkata' }, after).toISOString()).toBe('2026-12-12T03:30:00.000Z');
  });
  it('weekly Monday only', () => {
    const after = new Date('2026-12-11T12:00:00.000Z'); // Friday
    expect(nextOccurrence({ frequency: 'weekly', time: '08:00', weekdays: [1], timezone: 'UTC' }, after).toISOString()).toBe('2026-12-14T08:00:00.000Z');
  });
  it('is strictly after the given time', () => {
    const at = new Date('2026-12-11T08:00:00.000Z');
    expect(nextOccurrence({ frequency: 'daily', time: '08:00', weekdays: [], timezone: 'UTC' }, at).toISOString()).toBe('2026-12-12T08:00:00.000Z');
  });
});

describe('retryDelayMs', () => {
  it('backs off 1, 5, 30 minutes', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 300_000, 1_800_000, 1_800_000]);
  });
});
