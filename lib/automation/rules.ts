import type { AutomationInput, AutomationLead, AutomationTrigger } from '@/models/automation';
import type { NotificationType } from '@/models/notification';

export function matchesRule(rule: Pick<AutomationInput, 'trigger' | 'conditions'>, lead: AutomationLead, now = new Date()) {
  if (!lead.ownerId) return false;
  if (rule.conditions.status && rule.conditions.status !== lead.status) return false;
  if (rule.conditions.source && rule.conditions.source !== lead.source) return false;
  if (rule.trigger === 'lead.follow_up_due') {
    if (['CONVERTED', 'LOST'].includes(lead.status) || !lead.nextFollowUpAt) return false;
    return new Date(lead.nextFollowUpAt).getTime() <= now.getTime();
  }
  return true;
}
export function eventKey(trigger: AutomationTrigger, lead: AutomationLead) {
  if (trigger === 'lead.created') return `lead:${lead.id}:created:${lead.ownerId}`;
  if (trigger === 'lead.assigned') return `lead:${lead.id}:assigned:${lead.ownerId}:${lead.updatedAt}`;
  return `lead:${lead.id}:follow-up:${lead.ownerId}:${lead.nextFollowUpAt}`;
}
export function previewNotification(rule: Pick<AutomationInput, 'trigger'>, lead: AutomationLead) {
  const type: NotificationType = rule.trigger === 'lead.follow_up_due' ? 'task.reminder' : rule.trigger;
  return {
    type, title: rule.trigger === 'lead.created' ? 'New lead added' : rule.trigger === 'lead.assigned' ? 'Lead assigned to you' : 'Lead follow-up due',
    description: lead.fullName || 'Unnamed lead', href: `/app/leads?leadId=${encodeURIComponent(lead.id)}`,
  };
}
export function automationSchemaMissing(error: unknown) {
  const e = error as { code?: string; meta?: { code?: string; message?: string } } | null;
  return e?.code === 'P2021' || e?.code === 'P2022' || (e?.code === 'P2010' && ['42P01', '42703'].includes(e.meta?.code || ''));
}
