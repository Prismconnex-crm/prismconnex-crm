import { describe, expect, it } from 'vitest';
import {
  FUTURE_SEQUENCE_NODE_TYPES, GraphSequenceDraftSchema, SEQUENCE_CONDITION_FIELDS, SequenceGraphSchema, SequenceGraphSettingsSchema,
} from '@/models/sequence-graph';
import { BLANK_SEQUENCE_GRAPH, SEQUENCE_TEMPLATE_GRAPH, linearToGraph, startNodeOf, validateSequenceGraph } from '@/lib/sequences/graph';

const settings = { name: 'Expo follow-up', provider: 'gmail', eventName: 'Expo', timezone: 'Asia/Kolkata', startHour: 9, endHour: 17, weekdays: [1, 2, 3, 4, 5], dailyLimit: 50 };

describe('sequence graph model', () => {
  it('the starter template is a valid graph with replied and task branches', () => {
    const graph = SEQUENCE_TEMPLATE_GRAPH();
    expect(SequenceGraphSchema.safeParse(graph).success).toBe(true);
    expect(validateSequenceGraph(graph).errors).toEqual([]);
    const fields = JSON.stringify(graph.nodes.filter((n) => n.type === 'condition').map((n) => n.config));
    expect(fields).toContain('replied');
    expect(fields).toContain('lastTask');
  });

  it('settings default to stop on reply, stop on converted/lost, exclusive, no re-enrollment', () => {
    expect(SequenceGraphSettingsSchema.parse({})).toEqual({
      stopOnReply: true, stopOnStatuses: ['CONVERTED', 'LOST'], reenroll: { mode: 'never' }, exclusive: true,
      stopOnMeeting: true, bounce: 'suppress', autoReplies: 'stop', unsubscribeLink: true, notifyOnReply: true, notifyOnReview: true,
    });
  });

  it('a graph draft carries the existing sending settings plus the graph', () => {
    const parsed = GraphSequenceDraftSchema.safeParse({ ...settings, mode: 'graph', graph: SEQUENCE_TEMPLATE_GRAPH(), recipients: [] });
    expect(parsed.success).toBe(true);
    expect(GraphSequenceDraftSchema.safeParse({ ...settings, mode: 'graph', graph: SEQUENCE_TEMPLATE_GRAPH(), recipients: [], startHour: 18 }).success).toBe(false);
  });

  it('converts a linear sequence: waits between emails and variables renamed', () => {
    const graph = linearToGraph([
      { waitDays: 0, subject: 'Hi {{firstName}}', body: 'Met you at {{ eventName }}, {{companyName}}' },
      { waitDays: 3, subject: 'Following up', body: 'Body 2' },
      { waitDays: 4, subject: 'Last note', body: 'Body 3' },
    ]);
    expect(validateSequenceGraph(graph).valid).toBe(true);
    const order: string[] = [];
    for (let id: string | null = startNodeOf(graph)!.id; id; id = graph.edges.find((e) => e.source === id)?.target ?? null) order.push(graph.nodes.find((n) => n.id === id)!.type);
    expect(order).toEqual(['sequence.start', 'send_email', 'delay', 'send_email', 'delay', 'send_email']);
    const first = graph.nodes.find((n) => n.type === 'send_email')!.config as { subject: string; body: string };
    expect(first.subject).toBe('Hi {{FirstName}}');
    expect(first.body).toBe('Met you at {{EventName}}, {{CompanyName}}');
  });

  it('activation needs subjects, bodies, task titles and at least one action', () => {
    const blank = BLANK_SEQUENCE_GRAPH();
    expect(validateSequenceGraph(blank).errors.map((e) => e.message)).toContain('Add at least one email or task');
    const graph = SEQUENCE_TEMPLATE_GRAPH();
    const email = graph.nodes.find((n) => n.type === 'send_email')!;
    (email.config as { subject: string }).subject = '';
    const task = graph.nodes.find((n) => n.type === 'call_task')!;
    (task.config as { title: string }).title = '';
    const messages = validateSequenceGraph(graph).errors.map((e) => e.message);
    expect(messages).toContain('Add a subject and message');
    expect(messages).toContain('Add a task title');
  });

  it('click tracking is a future step only and conditions include engagement fields', () => {
    expect(FUTURE_SEQUENCE_NODE_TYPES).toContain('clicked_link');
    expect(SEQUENCE_CONDITION_FIELDS).toEqual(expect.arrayContaining(['replied', 'lastTask', 'status', 'score']));
    expect(SequenceGraphSchema.safeParse({ nodes: [{ id: 'c', type: 'clicked_link', position: { x: 0, y: 0 }, config: {} }], edges: [] }).success).toBe(false);
  });
});
