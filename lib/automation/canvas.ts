import {
  APPROVAL_BY_DEFAULT, FUTURE_ACTION_TYPES, FUTURE_TRIGGER_TYPES, isActionType, isTriggerType,
  type AutomationEdge, type AutomationGraph, type AutomationNode, type NodeConfig, type NodeType, type RuleInput,
} from '@/models/automation';
import { outgoing, type GraphLike } from '@/lib/automation/graph';

// ─── Palette ─────────────────────────────────────────────────────────────────

export type NodeKind = 'trigger' | 'condition' | 'delay' | 'action' | 'stop';
export type PaletteEntry = { group: string; type: string; label: string; description: string; disabled?: string };

export function kindOf(type: string): NodeKind {
  if (isTriggerType(type)) return 'trigger';
  if (type === 'condition' || type === 'delay' || type === 'stop') return type;
  return 'action';
}

/** Tailwind classes per kind: trigger violet, condition amber, delay slate, action blue, stop red. */
export const KIND_STYLES: Record<NodeKind, { ring: string; chip: string; dot: string }> = {
  trigger: { ring: 'border-violet-400 dark:border-violet-500/70', chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300', dot: '#8b5cf6' },
  condition: { ring: 'border-amber-400 dark:border-amber-500/70', chip: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300', dot: '#f59e0b' },
  delay: { ring: 'border-slate-400 dark:border-slate-500/70', chip: 'bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300', dot: '#64748b' },
  action: { ring: 'border-blue-400 dark:border-blue-500/70', chip: 'bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300', dot: '#3b82f6' },
  stop: { ring: 'border-red-400 dark:border-red-500/70', chip: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300', dot: '#ef4444' },
};

const FUTURE_LABELS: Record<string, string> = {
    'email.received': 'Email received', 'email.engaged': 'Email opened / clicked',
    'event.approaching': 'Event approaching', 'meeting.booked': 'Meeting booked',
    'task.completed': 'Task completed', 'contact.created': 'New contact', 'company.created': 'New company',
    enroll_sequence: 'Enroll in sequence', remove_from_sequence: 'Remove from sequence',
};

const LATER_TRIGGER = 'Available with Sequence Studio, reply detection or Event Graph (later update)';
export const PALETTE: PaletteEntry[] = [
  { group: 'Triggers', type: 'lead.created', label: 'New lead added', description: 'A lead is created in this workspace' },
  { group: 'Triggers', type: 'lead.assigned', label: 'Lead assigned', description: 'A lead gets a new owner' },
  { group: 'Triggers', type: 'lead.status_changed', label: 'Lead status changed', description: 'Optionally from/to a specific status' },
  { group: 'Triggers', type: 'lead.score_changed', label: 'Lead score changed', description: 'Optionally when a threshold is crossed' },
  { group: 'Triggers', type: 'lead.follow_up_due', label: 'Follow-up due', description: "A lead's follow-up date arrives" },
  { group: 'Triggers', type: 'deal.created', label: 'Deal created', description: 'A lead is converted to a deal' },
  { group: 'Triggers', type: 'schedule', label: 'Scheduled', description: 'Daily or weekly, over matching leads' },
  { group: 'Triggers', type: 'sequence.replied', label: 'Prospect replied', description: 'A lead replied to a sequence email' },
  { group: 'Triggers', type: 'sequence.meeting_booked', label: 'Meeting booked', description: 'A sequence lead got a meeting on the calendar' },
  { group: 'Triggers', type: 'sequence.completed', label: 'Sequence completed', description: 'A lead finished a sequence without replying' },
  ...FUTURE_TRIGGER_TYPES.map((type) => ({
    group: 'Triggers' as const, type, label: FUTURE_LABELS[type], description: FUTURE_LABELS[type], disabled: LATER_TRIGGER,
  })),
  { group: 'Logic', type: 'condition', label: 'If / else', description: 'Branch on lead fields with AND/OR rules' },
  { group: 'Logic', type: 'delay', label: 'Wait', description: 'Pause for minutes, hours or days' },
  { group: 'Actions', type: 'notify', label: 'Send notification', description: 'In-app alert to the owner or a member' },
  { group: 'Actions', type: 'internal_email', label: 'Internal email', description: 'Email a team member from your mailbox' },
  { group: 'Actions', type: 'send_email', label: 'Email the lead', description: 'Personalized email via Gmail or Outlook' },
  { group: 'Actions', type: 'create_task', label: 'Create task', description: 'Follow-up task for the owner' },
  { group: 'Actions', type: 'assign_lead', label: 'Assign lead', description: 'To a member or round-robin' },
  { group: 'Actions', type: 'change_status', label: 'Change status', description: 'Move the lead to another stage' },
  { group: 'Actions', type: 'update_lead', label: 'Update lead', description: 'Job title, company, phone, follow-up' },
  { group: 'Actions', type: 'score_lead', label: 'Calculate score', description: 'Points from matching rules (0–100)' },
  { group: 'Actions', type: 'create_deal', label: 'Create deal', description: 'Convert the lead into a deal' },
  { group: 'Actions', type: 'webhook', label: 'Call webhook', description: 'One of your signed webhook endpoints' },
  { group: 'Actions', type: 'enroll_sequence', label: 'Enroll in sequence', description: 'Add the lead to an active conditional sequence' },
  { group: 'Actions', type: 'remove_from_sequence', label: 'Remove from sequence', description: 'Stop the lead in a sequence' },
  { group: 'Actions', type: 'stop', label: 'Stop', description: 'End the workflow here' },
  ...FUTURE_ACTION_TYPES.map((type) => ({
    group: 'Actions' as const, type, label: FUTURE_LABELS[type], description: FUTURE_LABELS[type], disabled: 'Available with conditional Sequence Studio (next update)',
  })),
];

export function labelOf(type: string) {
  return PALETTE.find((e) => e.type === type)?.label ?? type;
}

export function defaultConfig<T extends NodeType>(type: T): NodeConfig<T> {
  const approval = (APPROVAL_BY_DEFAULT as readonly string[]).includes(type) ? { requireApproval: true } : {};
  const defaults: { [K in NodeType]: NodeConfig<K> } = {
    'lead.created': {}, 'lead.assigned': {}, 'lead.status_changed': {}, 'lead.score_changed': {}, 'lead.follow_up_due': {}, 'deal.created': {},
    'sequence.replied': {}, 'sequence.completed': {}, 'sequence.meeting_booked': {},
    schedule: { schedule: { frequency: 'daily', time: '09:00', weekdays: [], timezone: browserTimezone() } },
    condition: { combinator: 'and', rules: [{ field: 'score', operator: 'gte', value: 50 }] },
    delay: { amount: 1, unit: 'days' },
    notify: { recipient: 'owner', title: 'Automation: {{FullName}}' },
    internal_email: { provider: 'gmail', recipient: 'owner', subject: 'Lead update: {{FullName}}', body: '{{FullName}} at {{CompanyName}} needs attention.' },
    send_email: { provider: 'gmail', subject: 'Hi {{FirstName}}', body: 'Hi {{FirstName}},\n\n…\n\n{{SalesRepName}}', fallbacks: { FirstName: 'there' }, ...approval },
    create_task: { title: 'Follow up with {{FullName}}', dueInDays: 1, assignee: 'owner' },
    assign_lead: { mode: 'round_robin' },
    change_status: { status: 'CONTACTED' },
    update_lead: { fields: { followUpInDays: 3 } },
    score_lead: { base: 0, rules: [{ conditions: { combinator: 'and', rules: [{ field: 'hasEmail', operator: 'eq', value: true }] }, points: 20 }] },
    create_deal: { dealName: '{{CompanyName}} opportunity', amount: 0, fallbacks: { CompanyName: 'New' } },
    webhook: { endpointId: '', ...approval },
    enroll_sequence: { sequenceId: '' },
    remove_from_sequence: { sequenceId: '' },
    stop: {},
  };
  return defaults[type] as NodeConfig<T>;
}

function browserTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

export function newNodeId() {
  return `n_${Math.random().toString(36).slice(2, 10)}`;
}

// ─── React Flow mapping ─────────────────────────────────────────────────────

export type FlowNode = { id: string; type: 'automation'; position: { x: number; y: number }; data: { node: AutomationNode }; selected?: boolean };
export type FlowEdge = { id: string; source: string; target: string; sourceHandle?: string | null; label?: string; type?: string };

export function toFlow(graph: GraphLike): { nodes: FlowNode[]; edges: FlowEdge[] } {
  return {
    nodes: graph.nodes.map((node) => ({ id: node.id, type: 'automation', position: node.position, data: { node: node as AutomationNode } })),
    edges: graph.edges.map((edge) => ({
      id: edge.id, source: edge.source, target: edge.target,
      ...(edge.branch ? { sourceHandle: edge.branch, label: edge.branch === 'yes' ? 'Yes' : 'No' } : {}),
    })),
  };
}

export function fromFlow(nodes: FlowNode[], edges: FlowEdge[]): AutomationGraph {
  return {
    nodes: nodes.map((n) => ({ ...n.data.node, position: { x: n.position.x, y: n.position.y } }) as AutomationNode),
    edges: edges.map((e): AutomationEdge => ({
      id: e.id, source: e.source, target: e.target,
      ...(e.sourceHandle === 'yes' || e.sourceHandle === 'no' ? { branch: e.sourceHandle } : {}),
    })),
  };
}

/** Live check while dragging a connection; the same rules validateGraph enforces on save. */
export function canConnect(graph: GraphLike, c: { source: string; target: string; sourceHandle?: string | null }, isStart: (type: string) => boolean = isTriggerType): { ok: boolean; reason?: string } {
  if (c.source === c.target) return { ok: false, reason: 'A step cannot connect to itself' };
  const source = graph.nodes.find((n) => n.id === c.source);
  const target = graph.nodes.find((n) => n.id === c.target);
  if (!source || !target) return { ok: false, reason: 'Step not found' };
  if (isStart(target.type)) return { ok: false, reason: `Nothing can connect into the ${isStart === isTriggerType ? 'trigger' : 'start step'}` };
  if (source.type === 'stop') return { ok: false, reason: 'Stop must be the last step' };
  const out = outgoing(graph, source.id);
  if (source.type === 'condition') {
    const branch = c.sourceHandle === 'no' ? 'no' : 'yes';
    if (out.some((e) => e.branch === branch)) return { ok: false, reason: `The ${branch === 'yes' ? 'Yes' : 'No'} path is already connected` };
  } else if (out.length) {
    return { ok: false, reason: 'This step already has a next step' };
  }
  // Loop check: can we already reach source from target?
  const seen = new Set<string>();
  const stack = [target.id];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === source.id) return { ok: false, reason: 'Would create a loop' };
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of outgoing(graph, id)) stack.push(e.target);
  }
  return { ok: true };
}

export function summarize(node: AutomationNode): string {
  const c = node.config as Record<string, unknown>;
  switch (node.type) {
    case 'sequence.replied': case 'sequence.completed': case 'sequence.meeting_booked': return c.sequenceId ? 'In one sequence' : 'In any sequence';
    case 'lead.status_changed': return [c.from && `from ${c.from}`, c.to && `to ${c.to}`].filter(Boolean).join(' ') || 'Any status change';
    case 'lead.score_changed': return c.threshold !== undefined ? `Crosses ${c.threshold}` : 'Any score change';
    case 'schedule': { const s = (node.config as NodeConfig<'schedule'>).schedule; return `${s.frequency === 'daily' ? 'Daily' : 'Weekly'} at ${s.time} (${s.timezone})`; }
    case 'condition': { const g = node.config as NodeConfig<'condition'>; return `${g.rules.length} rule${g.rules.length === 1 ? '' : 's'} (${g.combinator.toUpperCase()})`; }
    case 'delay': return `${c.amount} ${c.unit}`;
    case 'notify': return String(c.title ?? '');
    case 'send_email': case 'internal_email': return String(c.subject ?? '');
    case 'create_task': return `${c.title} · due in ${c.dueInDays}d`;
    case 'assign_lead': return c.mode === 'round_robin' ? 'Round-robin' : 'Specific member';
    case 'change_status': return `→ ${c.status}`;
    case 'score_lead': return `Base ${c.base} + ${(c.rules as unknown[]).length} rule(s)`;
    case 'create_deal': return String(c.dealName ?? '');
    case 'webhook': return c.endpointId ? 'Endpoint selected' : 'Choose an endpoint';
    case 'enroll_sequence': case 'remove_from_sequence': return c.sequenceId ? 'Sequence selected' : 'Choose a sequence';
    default: return isActionType(node.type) || isTriggerType(node.type) ? '' : '';
  }
}

// ─── Templates ───────────────────────────────────────────────────────────────

type Step = { id: string; type: NodeType; config?: object };
/** Lays steps out top-to-bottom; `branches` puts a condition's Yes/No steps side by side. */
function chain(steps: Step[], branches?: { from: string; yes: Step[]; no: Step[] }): AutomationGraph {
  const nodes: AutomationNode[] = [];
  const edges: AutomationEdge[] = [];
  const place = (list: Step[], x: number, y0: number, from?: { id: string; branch?: 'yes' | 'no' }) => {
    let prev = from;
    list.forEach((s, i) => {
      nodes.push({ id: s.id, type: s.type, position: { x, y: y0 + i * 130 }, config: s.config ?? defaultConfig(s.type) } as AutomationNode);
      if (prev) edges.push({ id: `e_${prev.id}_${s.id}`, source: prev.id, target: s.id, ...(prev.branch ? { branch: prev.branch } : {}) });
      prev = { id: s.id };
    });
  };
  place(steps, 260, 0);
  if (branches) {
    const y = steps.length * 130;
    place(branches.yes, 60, y, { id: branches.from, branch: 'yes' });
    place(branches.no, 460, y, { id: branches.from, branch: 'no' });
  }
  return { nodes, edges };
}

export type Template = { id: string; name: string; description: string; available: boolean; build: () => RuleInput };
const unavailable = (id: string, name: string, description: string): Template => ({
  id, name, description, available: false, build: () => { throw new Error('This template is not available yet'); },
});

export const TEMPLATES: Template[] = [
  {
    id: 'new-lead-alert', name: 'New Lead Alert', available: true,
    description: 'Notify the owner the moment a lead is added.',
    build: () => ({
      name: 'New Lead Alert', reentry: { mode: 'once' },
      graph: chain([
        { id: 't', type: 'lead.created' },
        { id: 'notify', type: 'notify', config: { recipient: 'owner', title: 'New lead: {{FullName}}', message: '{{JobTitle}} at {{CompanyName}}' } },
      ]),
    }),
  },
  {
    id: 'lead-scoring', name: 'Lead Scoring', available: true,
    description: 'Score new leads and alert the owner about hot ones.',
    build: () => ({
      name: 'Lead Scoring', reentry: { mode: 'once' },
      graph: chain([
        { id: 't', type: 'lead.created' },
        { id: 'score', type: 'score_lead', config: { base: 20, rules: [
          { conditions: { combinator: 'and', rules: [{ field: 'source', operator: 'in', value: ['EVENT', 'REFERRAL'] }] }, points: 25 },
          { conditions: { combinator: 'and', rules: [{ field: 'hasEmail', operator: 'eq', value: true }] }, points: 15 },
          { conditions: { combinator: 'or', rules: [
            { field: 'jobTitle', operator: 'contains', value: 'head' }, { field: 'jobTitle', operator: 'contains', value: 'director' },
            { field: 'jobTitle', operator: 'contains', value: 'chief' }, { field: 'jobTitle', operator: 'contains', value: 'vp' },
          ] }, points: 25 },
        ] } },
        { id: 'hot', type: 'condition', config: { combinator: 'and', rules: [{ field: 'score', operator: 'gte', value: 60 }] } },
      ], {
        from: 'hot',
        yes: [{ id: 'alert', type: 'notify', config: { recipient: 'owner', title: 'Hot lead: {{FullName}}', message: 'Scored 60+ — reach out today.' } }],
        no: [{ id: 'end', type: 'stop' }],
      }),
    }),
  },
  {
    id: 'auto-assignment', name: 'Automatic Lead Assignment', available: true,
    description: 'Round-robin unassigned leads across sales reps.',
    build: () => ({
      name: 'Automatic Lead Assignment', reentry: { mode: 'once' },
      graph: chain([
        { id: 't', type: 'lead.created', config: { conditions: { combinator: 'and', rules: [{ field: 'ownerId', operator: 'is_empty' }] } } },
        { id: 'assign', type: 'assign_lead', config: { mode: 'round_robin' } },
        { id: 'notify', type: 'notify', config: { recipient: 'owner', title: 'Lead assigned to you: {{FullName}}' } },
      ]),
    }),
  },
  unavailable('event-outreach', 'Event Outreach Automation', 'Enroll exhibitors in an event sequence before the show.'),
  unavailable('meeting-follow-up', 'Meeting Follow-up', 'Follow up after a booked meeting.'),
  {
    id: 'inactive-reengagement', name: 'Inactive Lead Re-engagement', available: true,
    description: 'Every morning, find leads untouched for 14 days and nudge them.',
    build: () => ({
      name: 'Inactive Lead Re-engagement', reentry: { mode: 'cooldown', cooldownDays: 14 },
      graph: chain([
        { id: 't', type: 'schedule', config: {
          schedule: { frequency: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5], timezone: browserTimezone() },
          conditions: { combinator: 'and', rules: [
            { field: 'daysSinceUpdate', operator: 'gte', value: 14 },
            { field: 'status', operator: 'in', value: ['NEW', 'CONTACTED', 'NURTURING'] },
          ] },
        } },
        { id: 'task', type: 'create_task', config: { title: 'Re-engage {{FullName}}', dueInDays: 1, assignee: 'owner' } },
        { id: 'mail', type: 'send_email', config: {
          provider: 'gmail', requireApproval: true, subject: 'Still interested, {{FirstName}}?', fallbacks: { FirstName: 'there' },
          body: 'Hi {{FirstName}},\n\nI wanted to check whether this is still a priority for you. Happy to help whenever suits.\n\n{{SalesRepName}}',
        } },
      ]),
    }),
  },
  unavailable('reply-notification', 'Prospect Reply Notification', 'Alert the owner when a prospect replies to a sequence.'),
  unavailable('post-event', 'Post-event Follow-up', 'Follow up with prospects met at an event.'),
  {
    id: 'deal-creation', name: 'Deal Creation Automation', available: true,
    description: 'Create a deal when a lead becomes Qualified.',
    build: () => ({
      name: 'Deal Creation Automation', reentry: { mode: 'once' },
      graph: chain([
        { id: 't', type: 'lead.status_changed', config: { to: 'QUALIFIED' } },
        { id: 'deal', type: 'create_deal', config: { dealName: '{{CompanyName}} opportunity', amount: 0, fallbacks: { CompanyName: 'New' } } },
        { id: 'notify', type: 'notify', config: { recipient: 'owner', title: 'Deal created for {{FullName}}' } },
      ]),
    }),
  },
];

export const BLANK_RULE = (): RuleInput => ({
  name: 'Untitled automation', reentry: { mode: 'once' },
  graph: { nodes: [{ id: 't', type: 'lead.created', position: { x: 260, y: 0 }, config: {} } as AutomationNode], edges: [] },
});
