import type { NotificationType } from '@/models/notification';

/**
 * Default lead alerts that fire when no automation rule owns the trigger.
 * Event keys match Automation v1 so already-delivered alerts stay deduplicated.
 */
type AlertLead = { id: string; fullName: string | null; ownerId: string | null; updatedAt: string };
export type LegacyTrigger = 'lead.created' | 'lead.assigned';

export function legacyEventKey(trigger: LegacyTrigger, lead: AlertLead) {
  return trigger === 'lead.created'
    ? `lead:${lead.id}:created:${lead.ownerId}`
    : `lead:${lead.id}:assigned:${lead.ownerId}:${lead.updatedAt}`;
}

export function legacyNotification(trigger: LegacyTrigger, lead: AlertLead): { type: NotificationType; title: string; description: string; href: string } {
  return {
    type: trigger,
    title: trigger === 'lead.created' ? 'New lead added' : 'Lead assigned to you',
    description: lead.fullName || 'Unnamed lead',
    href: `/app/leads?leadId=${encodeURIComponent(lead.id)}`,
  };
}
