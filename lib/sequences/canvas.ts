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
  { group: 'Steps', type: 'send_email', label: 'Send email', description: "From the owner's Gmail or Outlook mailbox" },
  { group: 'Steps', type: 'call_task', label: 'Phone call task', description: 'A call for the rep, optionally waits until done' },
  { group: 'Steps', type: 'linkedin_task', label: 'LinkedIn task', description: 'A manual LinkedIn touch for the rep' },
  { group: 'Steps', type: 'internal_task', label: 'Internal task', description: 'A follow-up task for you or a teammate' },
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
  replied: 'Replied', lastTask: 'Last task', status: 'Status', score: 'Score', source: 'Source', ownerId: 'Owner',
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
        if (first.field === 'lastTask') return `Task ${first.value === 'overdue' ? 'went overdue' : 'was completed'}?`;
        return `${FIELD_NAMES[first.field] ?? first.field} ${first.operator.replace('_', ' ')} ${Array.isArray(first.value) ? first.value.join(', ') : String(first.value ?? '')}`.trim();
      }
      return `${g.rules.length} rules (${g.combinator.toUpperCase()})`;
    }
    case 'delay': return `${c.amount} ${c.unit}`;
    case 'send_email': return String(c.subject || 'Add a subject');
    case 'call_task': case 'linkedin_task': case 'internal_task': {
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
    case 'linkedin_task': return { title: 'Connect with {{FullName}} on LinkedIn', dueInDays: 1, assignee: 'owner', waitForCompletion: false };
    case 'internal_task': return { title: 'Review {{FullName}} at {{CompanyName}}', dueInDays: 1, assignee: 'owner', waitForCompletion: false };
    default: return {};
  }
}

export function sequenceIcon(type: string): 'mail' | 'phone' | 'linkedin' | 'task' | undefined {
  return type === 'send_email' ? 'mail' : type === 'call_task' ? 'phone' : type === 'linkedin_task' ? 'linkedin' : type === 'internal_task' ? 'task' : undefined;
}
