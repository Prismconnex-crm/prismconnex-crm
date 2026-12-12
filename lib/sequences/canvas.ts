import type { GraphNodeLike } from '@/lib/automation/graph';
import type { NodeKind, PaletteEntry } from '@/lib/automation/canvas';
import type { ConditionGroup } from '@/models/automation';
import { SEQUENCE_START, type TaskConfig } from '@/models/sequence-graph';

export const SEQUENCE_GROUPS = ['Start', 'Logic', 'Steps'] as const;

export const SEQUENCE_PALETTE: PaletteEntry[] = [
  { group: 'Start', type: SEQUENCE_START, label: 'Enrolled', description: 'Where every recipient begins' },
  { group: 'Logic', type: 'condition', label: 'If / else', description: 'Replied, last task, lead status, score and fields' },
  { group: 'Logic', type: 'delay', label: 'Wait', description: 'Pause for minutes, hours or days' },
  { group: 'Logic', type: 'clicked_link', label: 'Clicked a link', description: 'Needs click tracking', disabled: 'Click tracking is not enabled (planned as an opt-in update)' },
  { group: 'Steps', type: 'send_email', label: 'Automatic email', description: "Sent from the owner's Gmail or Outlook mailbox" },
  { group: 'Steps', type: 'manual_email_task', label: 'Manual email task', description: 'The rep writes and sends a personal email' },
  { group: 'Steps', type: 'call_task', label: 'Phone call task', description: 'A call for the rep, optionally waits until done' },
  { group: 'Steps', type: 'linkedin_task', label: 'LinkedIn task', description: 'A manual LinkedIn touch for the rep' },
  { group: 'Steps', type: 'meeting_task', label: 'Meeting scheduling task', description: 'The rep books a meeting, optionally waits' },
  { group: 'Steps', type: 'internal_task', label: 'Follow-up task', description: 'A follow-up task for you or a teammate' },
  { group: 'Steps', type: 'notify', label: 'Internal notification', description: 'Notify the owner or a teammate in the CRM' },
  { group: 'Steps', type: 'stop', label: 'End sequence', description: 'Finish here for this recipient' },
];

export function sequenceKindOf(type: string): NodeKind {
  if (type === SEQUENCE_START) return 'trigger';
  if (type === 'condition' || type === 'delay' || type === 'stop') return type;
  return 'action';
}

export function sequenceLabelOf(type: string) {
  return SEQUENCE_PALETTE.find((e) => e.type === type)?.label ?? type;
}

const FIELD_NAMES: Record<string, string> = {
  replied: 'Replied', lastTask: 'Last task', bounced: 'Bounced', autoReplied: 'Out-of-office reply', meetingBooked: 'Meeting booked', status: 'Status', score: 'Score', source: 'Source', ownerId: 'Owner',
  jobTitle: 'Job title', companyName: 'Company', country: 'Country', daysSinceUpdate: 'Days since update', hasEmail: 'Has email',
};

export function sequenceSummary(node: GraphNodeLike): string {
  const c = node.config as Record<string, unknown>;
  switch (node.type) {
    case SEQUENCE_START: return 'Recipients start here';
    case 'condition': {
      const g = node.config as ConditionGroup;
      const first = g.rules[0];
      if (g.rules.length === 1 && first && !('combinator' in first)) {
        if (first.field === 'replied') return first.value === false ? 'Has not replied?' : 'Has replied?';
        if (first.field === 'bounced') return first.value === false ? 'Did not bounce?' : 'Email bounced?';
        if (first.field === 'meetingBooked') return first.value === false ? 'No meeting yet?' : 'Meeting booked?';
        if (first.field === 'autoReplied') return first.value === false ? 'No out-of-office?' : 'Out-of-office reply?';
        if (first.field === 'lastTask') return `Task ${first.value === 'overdue' ? 'went overdue' : 'was completed'}?`;
        return `${FIELD_NAMES[first.field] ?? first.field} ${first.operator.replace('_', ' ')} ${Array.isArray(first.value) ? first.value.join(', ') : String(first.value ?? '')}`.trim();
      }
      return `${g.rules.length} rules (${g.combinator.toUpperCase()})`;
    }
    case 'delay': {
      if (c.mode === 'event') {
        const days = Number(c.offsetDays);
        const when = days === 0 ? 'On the event day' : `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days < 0 ? 'before' : 'after'} the event`;
        return `${when}, ${String(c.hour).padStart(2, '0')}:00`;
      }
      return `${c.amount} ${c.unit}`;
    }
    case 'send_email': return `${String(c.subject || 'Add a subject')}${c.variantB ? ' · A/B' : ''}`;
    case 'notify': return String(c.message || 'Add a message');
    case 'manual_email_task': case 'call_task': case 'linkedin_task': case 'meeting_task': case 'internal_task': {
      const t = node.config as TaskConfig;
      return `${t.title || 'Add a title'} · due ${t.dueInDays}d${t.waitForCompletion ? ' · waits' : ''}`;
    }
    case 'stop': return 'Recipient finishes';
    default: return '';
  }
}

export function sequenceDefaultConfig(type: string): unknown {
  switch (type) {
    case 'condition': return { combinator: 'and', rules: [{ field: 'replied', operator: 'eq', value: true }] };
    case 'delay': return { amount: 2, unit: 'days' };
    case 'send_email': return { subject: 'Following up, {{FirstName}}', body: 'Hi {{FirstName}},\n\n…\n\n{{SalesRepName}}', fallbacks: { FirstName: 'there' } };
    case 'call_task': return { title: 'Call {{FullName}}', dueInDays: 1, assignee: 'owner', waitForCompletion: true };
    case 'manual_email_task': return { title: 'Write a personal email to {{FullName}}', dueInDays: 1, assignee: 'owner', waitForCompletion: false };
    case 'meeting_task': return { title: 'Book a meeting with {{FullName}} at {{CompanyName}}', dueInDays: 2, assignee: 'owner', waitForCompletion: true };
    case 'notify': return { message: '{{FullName}} reached this step in the sequence', recipient: 'owner' };
    case 'linkedin_task': return { title: 'Connect with {{FullName}} on LinkedIn', dueInDays: 1, assignee: 'owner', waitForCompletion: false };
    case 'internal_task': return { title: 'Review {{FullName}} at {{CompanyName}}', dueInDays: 1, assignee: 'owner', waitForCompletion: false };
    default: return {};
  }
}

export function sequenceIcon(type: string): 'mail' | 'phone' | 'linkedin' | 'task' | undefined {
  if (type === 'send_email' || type === 'manual_email_task') return 'mail';
  if (type === 'call_task') return 'phone';
  if (type === 'linkedin_task') return 'linkedin';
  if (type === 'internal_task' || type === 'meeting_task' || type === 'notify') return 'task';
  return undefined;
}
