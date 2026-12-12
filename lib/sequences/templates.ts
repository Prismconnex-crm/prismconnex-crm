import { SEQUENCE_START, type SequenceGraph, type SequenceNode, type TaskConfig } from '@/models/sequence-graph';

/**
 * Reusable starting points for new sequences. Pure: each call returns a fresh
 * graph, so editing a new sequence never mutates a template.
 */

type Step =
  | { kind: 'email'; subject: string; body: string; fallbacks?: Record<string, string> }
  | { kind: 'wait'; days: number }
  | { kind: 'event_wait'; offsetDays: number; hour?: number }
  | { kind: 'task'; type: 'manual_email_task' | 'call_task' | 'linkedin_task' | 'meeting_task' | 'internal_task'; title: string; dueInDays?: number; wait?: boolean }
  | { kind: 'notify'; message: string }
  /** If the prospect replied, end; otherwise continue down the main line. */
  | { kind: 'stop_if_replied' };

const COMMON_FALLBACKS = { FirstName: 'there', CompanyName: 'your team' };

/** Lays steps out top to bottom; reply checks branch "yes" to an End step on the left. */
export function buildChain(steps: Step[]): SequenceGraph {
  const nodes: SequenceNode[] = [{ id: 'start', type: SEQUENCE_START, position: { x: 300, y: 0 }, config: {} }];
  const edges: SequenceGraph['edges'] = [];
  let previous = 'start';
  let branch: 'no' | undefined;
  let y = 0;
  let n = 0;
  const link = (target: string) => {
    edges.push({ id: `e${edges.length + 1}`, source: previous, target, ...(branch ? { branch } : {}) });
    branch = undefined;
    previous = target;
  };
  for (const step of steps) {
    n++;
    y += 120;
    const id = `${step.kind}_${n}`;
    const position = { x: 300, y };
    if (step.kind === 'email') {
      nodes.push({ id, type: 'send_email', position, config: { subject: step.subject, body: step.body, fallbacks: { ...COMMON_FALLBACKS, ...step.fallbacks } } });
    } else if (step.kind === 'wait') {
      nodes.push({ id, type: 'delay', position, config: { amount: step.days, unit: 'days' } });
    } else if (step.kind === 'event_wait') {
      nodes.push({ id, type: 'delay', position, config: { mode: 'event', offsetDays: step.offsetDays, hour: step.hour ?? 9 } });
    } else if (step.kind === 'task') {
      const config: TaskConfig = { title: step.title, dueInDays: step.dueInDays ?? 1, assignee: 'owner', waitForCompletion: Boolean(step.wait) };
      nodes.push({ id, type: step.type, position, config });
    } else if (step.kind === 'notify') {
      nodes.push({ id, type: 'notify', position, config: { message: step.message, recipient: 'owner' } });
    } else {
      nodes.push({ id, type: 'condition', position, config: { combinator: 'and', rules: [{ field: 'replied', operator: 'eq', value: true }] } });
      link(id);
      const end = `end_${n}`;
      nodes.push({ id: end, type: 'stop', position: { x: 40, y: y + 110 }, config: {} });
      edges.push({ id: `e${edges.length + 1}`, source: id, target: end, branch: 'yes' });
      branch = 'no';
      continue;
    }
    link(id);
  }
  return { nodes, edges };
}

export type SequenceTemplate = {
  id: string;
  name: string;
  description: string;
  /** Needs an event (date) chosen before it can activate. */
  needsEvent?: boolean;
  graph: () => SequenceGraph;
};

export const SEQUENCE_TEMPLATES: SequenceTemplate[] = [
  {
    id: 'cold_outreach', name: 'Cold email outreach',
    description: 'Three short emails over ten days, a LinkedIn touch, and a stop as soon as they reply.',
    graph: () => buildChain([
      { kind: 'email', subject: 'Quick question, {{FirstName}}', body: 'Hi {{FirstName}},\n\nI work with teams like {{CompanyName}} on **one specific problem**: [your value in one line].\n\nWould it be worth a 15-minute conversation?\n\n{{SenderName}}' },
      { kind: 'wait', days: 3 }, { kind: 'stop_if_replied' },
      { kind: 'task', type: 'linkedin_task', title: 'Connect with {{FullName}} on LinkedIn' },
      { kind: 'email', subject: 'Re: Quick question, {{FirstName}}', body: 'Hi {{FirstName}},\n\nFollowing up on my note. Here is how a similar team cut [metric] by [result].\n\nOpen to a short call?\n\n{{SenderName}}' },
      { kind: 'wait', days: 4 }, { kind: 'stop_if_replied' },
      { kind: 'email', subject: 'Should I close the loop?', body: 'Hi {{FirstName}},\n\nI have not heard back, so I will assume the timing is off. If that changes, just reply here.\n\n{{SenderName}}' },
    ]),
  },
  {
    id: 'new_lead', name: 'New lead follow-up',
    description: 'A same-day welcome, a call task that waits until done, and a check-in two days later.',
    graph: () => buildChain([
      { kind: 'email', subject: 'Thanks for your interest, {{FirstName}}', body: 'Hi {{FirstName}},\n\nThanks for getting in touch. I would love to understand what {{CompanyName}} is looking for.\n\nYou can pick a time here: {{MeetingLink}}\n\n{{SenderName}}', fallbacks: { MeetingLink: 'just reply with a time that suits you' } },
      { kind: 'task', type: 'call_task', title: 'Call {{FullName}} (new lead)', dueInDays: 1, wait: true },
      { kind: 'stop_if_replied' },
      { kind: 'wait', days: 2 },
      { kind: 'email', subject: 'Checking in', body: 'Hi {{FirstName}},\n\nI tried to reach you by phone. Is there a good time this week for a short call?\n\n{{SenderName}}' },
    ]),
  },
  {
    id: 'event_exhibitor', name: 'Event exhibitor outreach',
    description: 'Reach exhibitors before the show, ask for a stand visit, and follow up after.',
    needsEvent: true,
    graph: () => buildChain([
      { kind: 'event_wait', offsetDays: -21 },
      { kind: 'email', subject: 'Visiting your stand at {{EventName}}', body: 'Hi {{FirstName}},\n\nI saw {{CompanyName}} is exhibiting at {{EventName}} ({{EventDate}}). I will be there and would like to stop by your stand.\n\nWould a 10-minute slot work?\n\n{{SenderName}}' },
      { kind: 'event_wait', offsetDays: -7 }, { kind: 'stop_if_replied' },
      { kind: 'email', subject: 'Next week at {{EventName}}', body: 'Hi {{FirstName}},\n\nA quick nudge before {{EventName}}. Happy to work around your stand schedule.\n\n{{SenderName}}' },
      { kind: 'event_wait', offsetDays: 2 }, { kind: 'stop_if_replied' },
      { kind: 'email', subject: 'After {{EventName}}', body: 'Hi {{FirstName}},\n\nI hope the show went well for {{CompanyName}}. Would a short call next week be useful?\n\n{{SenderName}}' },
    ]),
  },
  {
    id: 'pre_event_meeting', name: 'Pre-event meeting booking',
    description: 'Book meetings for the show: invite 30, 14 and 7 days before, then a task on the day.',
    needsEvent: true,
    graph: () => eventPlanGraph(DEFAULT_EVENT_PLAN),
  },
  {
    id: 'post_event', name: 'Post-event follow-up',
    description: 'Follow up after the show while it is fresh, then hand over to a call.',
    needsEvent: true,
    graph: () => buildChain([
      { kind: 'event_wait', offsetDays: 1 },
      { kind: 'email', subject: 'Great to connect at {{EventName}}', body: 'Hi {{FirstName}},\n\nThanks for your time at {{EventName}}. As promised, here is a short summary of what we discussed.\n\nWould a follow-up call help {{CompanyName}}?\n\n{{SenderName}}' },
      { kind: 'wait', days: 4 }, { kind: 'stop_if_replied' },
      { kind: 'task', type: 'call_task', title: 'Call {{FullName}} after {{EventName}}', dueInDays: 2, wait: true },
      { kind: 'email', subject: 'Following up after {{EventName}}', body: 'Hi {{FirstName}},\n\nA quick follow-up in case my last note got buried.\n\n{{SenderName}}' },
    ]),
  },
  {
    id: 'product_intro', name: 'Product introduction',
    description: 'Introduce a product in two emails with a meeting link, then notify the rep.',
    graph: () => buildChain([
      { kind: 'email', subject: 'Introducing [product] to {{CompanyName}}', body: 'Hi {{FirstName}},\n\nWe just launched **[product]**, built for teams like yours to [benefit].\n\n- [Benefit one]\n- [Benefit two]\n\nSee it in 20 minutes: {{MeetingLink}}\n\n{{SenderName}}', fallbacks: { MeetingLink: 'reply and I will send a few times' } },
      { kind: 'wait', days: 5 }, { kind: 'stop_if_replied' },
      { kind: 'email', subject: 'A quick example for {{CompanyName}}', body: 'Hi {{FirstName}},\n\nHere is how [customer] uses [product] to [result].\n\nWorth a look?\n\n{{SenderName}}' },
      { kind: 'wait', days: 3 }, { kind: 'stop_if_replied' },
      { kind: 'notify', message: '{{FullName}} finished the product intro without replying' },
    ]),
  },
  {
    id: 're_engagement', name: 'Customer re-engagement',
    description: 'Reconnect with a quiet customer, then a call task if they stay quiet.',
    graph: () => buildChain([
      { kind: 'email', subject: 'It has been a while, {{FirstName}}', body: 'Hi {{FirstName}},\n\nIt has been a while since we last spoke. A lot has changed on our side, including [improvement].\n\nWould a quick catch-up be useful?\n\n{{SenderName}}' },
      { kind: 'wait', days: 7 }, { kind: 'stop_if_replied' },
      { kind: 'task', type: 'call_task', title: 'Re-engagement call with {{FullName}}', dueInDays: 2, wait: true },
      { kind: 'task', type: 'manual_email_task', title: 'Send {{FullName}} a personal note' },
    ]),
  },
];

export function templateById(id: string) {
  return SEQUENCE_TEMPLATES.find((t) => t.id === id) ?? null;
}

// ─── Event plan ──────────────────────────────────────────────────────────────

export type EventTouch = { offsetDays: number; channel: 'email' | 'call_task' | 'linkedin_task' | 'meeting_task'; subject?: string; body?: string; title?: string };

export const DEFAULT_EVENT_PLAN: EventTouch[] = [
  { offsetDays: -30, channel: 'email', subject: 'Meeting at {{EventName}}?', body: 'Hi {{FirstName}},\n\nAre you attending {{EventName}} on {{EventDate}}? I would like to set up a short meeting with {{CompanyName}} there.\n\nPick a slot: {{MeetingLink}}\n\n{{SenderName}}' },
  { offsetDays: -14, channel: 'email', subject: 'Let us book a time at {{EventName}}', body: 'Hi {{FirstName}},\n\nSlots at {{EventName}} are filling up. Would you like to reserve 20 minutes?\n\n{{MeetingLink}}\n\n{{SenderName}}' },
  { offsetDays: -7, channel: 'email', subject: 'One week to {{EventName}}', body: 'Hi {{FirstName}},\n\nA last note before {{EventName}}. If a meeting there is not possible, happy to talk afterwards.\n\n{{SenderName}}' },
  { offsetDays: 0, channel: 'meeting_task', title: 'Find {{FullName}} ({{CompanyName}}) at {{EventName}}' },
  { offsetDays: 2, channel: 'email', subject: 'Following up after {{EventName}}', body: 'Hi {{FirstName}},\n\nI hope {{EventName}} went well. Shall we pick up the conversation next week?\n\n{{SenderName}}' },
];

/** A dated plan: each touch waits until its day relative to the event, stopping once they reply. */
export function eventPlanGraph(plan: EventTouch[]): SequenceGraph {
  const sorted = [...plan].sort((a, b) => a.offsetDays - b.offsetDays);
  const steps: Step[] = [];
  sorted.forEach((touch, index) => {
    steps.push({ kind: 'event_wait', offsetDays: touch.offsetDays });
    if (index > 0) steps.push({ kind: 'stop_if_replied' });
    if (touch.channel === 'email') steps.push({ kind: 'email', subject: touch.subject ?? 'Following up', body: touch.body ?? 'Hi {{FirstName}},\n\n{{SenderName}}', fallbacks: { MeetingLink: 'just reply with a time' } });
    else steps.push({ kind: 'task', type: touch.channel, title: touch.title ?? 'Follow up with {{FullName}}', dueInDays: 0 });
  });
  return buildChain(steps);
}
