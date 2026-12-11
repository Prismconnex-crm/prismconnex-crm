import { describe, expect, it } from 'vitest';
import { AutomationInputSchema } from '@/models/automation';
import { matchesRule, previewNotification, eventKey } from '@/lib/automation/rules';

const lead = { id: 'lead-1', workspaceId: 'w1', fullName: 'Sample lead', ownerId: 'u1', status: 'NEW', source: 'MANUAL', nextFollowUpAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T09:00:00.000Z' };
const rule = AutomationInputSchema.parse({ name: 'Follow up', trigger: 'lead.follow_up_due', status: 'active', conditions: {} });
describe('automation rules', () => {
  it('validates supported triggers and bounded names', () => {
    expect(AutomationInputSchema.safeParse({ ...rule, trigger: 'send.email' }).success).toBe(false);
    expect(AutomationInputSchema.safeParse({ ...rule, name: ' ' }).success).toBe(false);
    expect(AutomationInputSchema.safeParse({ ...rule, conditions: { status: 'INVALID' } }).success).toBe(false);
  });
  it('matches due dates and excludes closed/unassigned leads', () => {
    const now = new Date('2026-12-08T10:01:00Z');
    expect(matchesRule(rule, lead, now)).toBe(true);
    expect(matchesRule(rule, { ...lead, status: 'CONVERTED' }, now)).toBe(false);
    expect(matchesRule(rule, { ...lead, status: 'LOST' }, now)).toBe(false);
    expect(matchesRule(rule, { ...lead, ownerId: null }, now)).toBe(false);
    expect(matchesRule(rule, lead, new Date('2026-12-08T09:00:00Z'))).toBe(false);
  });
  it('applies optional status and source conditions', () => {
    expect(matchesRule({ ...rule, conditions: { source: 'REFERRAL' } }, lead, new Date('2026-12-09'))).toBe(false);
    expect(matchesRule({ ...rule, conditions: { status: 'NEW', source: 'MANUAL' } }, lead, new Date('2026-12-09'))).toBe(true);
  });
  it('previews without persistence and uses safe internal links', () => {
    expect(previewNotification(rule, lead)).toMatchObject({ title: 'Lead follow-up due', description: 'Sample lead', href: '/app/leads?leadId=lead-1' });
  });
  it('deduplicates events but distinguishes changed follow-up dates and owners', () => {
    expect(eventKey(rule.trigger, lead)).toBe(eventKey(rule.trigger, { ...lead, updatedAt: '2026-12-09' }));
    expect(eventKey(rule.trigger, lead)).not.toBe(eventKey(rule.trigger, { ...lead, ownerId: 'u2' }));
    expect(eventKey(rule.trigger, lead)).not.toBe(eventKey(rule.trigger, { ...lead, nextFollowUpAt: '2026-12-10' }));
    expect(eventKey('lead.created', lead)).toBe('lead:lead-1:created:u1');
  });
});
