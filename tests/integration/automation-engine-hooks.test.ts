import { describe, expect, it, vi } from 'vitest';
import type { AutomationGraph } from '@/models/automation';
import { ActionError, StopRun, runGraph } from '@/lib/automation/interpreter';
import { validateGraph } from '@/lib/automation/graph';
import { evaluateConditions } from '@/lib/automation/conditions';
import { engineLead } from './automation-fixtures';

const p = { x: 0, y: 0 };
const now = new Date('2026-12-11T12:00:00.000Z');
const isStart = (type: string) => type === 'sequence.start';
// start → email → replied? yes: stop ; no: call task (wait) → lastTask completed? yes: email2 ; no: internal
const graph = {
  nodes: [
    { id: 's', type: 'sequence.start', position: p, config: {} },
    { id: 'e1', type: 'send_email', position: p, config: { subject: 'Hi', body: 'Hello' } },
    { id: 'r', type: 'condition', position: p, config: { combinator: 'and', rules: [{ field: 'replied', operator: 'eq', value: true }] } },
    { id: 'x', type: 'stop', position: p, config: {} },
    { id: 'call', type: 'call_task', position: p, config: { title: 'Call' } },
    { id: 't', type: 'condition', position: p, config: { combinator: 'and', rules: [{ field: 'lastTask', operator: 'eq', value: 'completed' }] } },
    { id: 'e2', type: 'send_email', position: p, config: { subject: 'Next', body: 'Body' } },
    { id: 'i', type: 'internal_task', position: p, config: { title: 'Check' } },
  ],
  edges: [
    { id: '1', source: 's', target: 'e1' }, { id: '2', source: 'e1', target: 'r' },
    { id: '3', source: 'r', target: 'x', branch: 'yes' as const }, { id: '4', source: 'r', target: 'call', branch: 'no' as const },
    { id: '5', source: 'call', target: 't' }, { id: '6', source: 't', target: 'e2', branch: 'yes' as const }, { id: '7', source: 't', target: 'i', branch: 'no' as const },
  ],
} as unknown as AutomationGraph;

const ok = () => vi.fn(async () => ({ status: 'succeeded' as const, message: 'done' }));
const handlers = () => ({ send_email: ok(), call_task: ok(), internal_task: ok() });
const run = (over: Partial<Parameters<typeof runGraph>[0]> = {}) => runGraph({
  graph, startAt: 's', lead: engineLead(), completed: new Set(), approved: new Set(),
  handlers: handlers(), executionId: 'r1', simulate: false, now, isStart, ...over,
});

describe('engine hooks', () => {
  it('validates a graph with a custom start type', () => {
    expect(validateGraph(graph, { isStart }).errors).toEqual([]);
    expect(validateGraph(graph).valid).toBe(false);
  });

  it('runs handlers keyed by any node type and before() facts reach conditions', async () => {
    const h = handlers();
    const before = vi.fn(async (node: { type: string }) => (node.type === 'condition' ? { facts: { replied: 'true' } } : undefined));
    const out = await run({ handlers: h, before });
    expect(h.send_email).toHaveBeenCalledOnce();
    expect(out.status).toBe('stopped');
    expect(out.steps.find((s) => s.nodeId === 'r')?.message).toBe('Yes path');
  });

  it('deferUntil waits at the same node without running the handler', async () => {
    const h = handlers();
    const until = new Date('2026-12-12T09:00:00.000Z');
    const out = await run({ handlers: h, before: async (node) => (node.type === 'send_email' ? { deferUntil: until, message: 'Outside sending hours' } : undefined) });
    expect(h.send_email).not.toHaveBeenCalled();
    expect(out).toMatchObject({ status: 'waiting', cursor: 'e1', resumeAt: until });
  });

  it('hold() keeps waiting at a completed task node, then its facts continue the run', async () => {
    const h = handlers();
    const until = new Date('2026-12-11T12:15:00.000Z');
    const waiting = await run({ handlers: h, startAt: 'call', hold: async (node) => (node.id === 'call' ? { until } : undefined) });
    expect(h.call_task).toHaveBeenCalledOnce();
    expect(waiting).toMatchObject({ status: 'waiting', cursor: 'call', resumeAt: until });

    const h2 = handlers();
    const done = await run({ handlers: h2, startAt: 'call', completed: new Set(['call']), hold: async (node) => (node.id === 'call' ? { facts: { lastTask: 'completed' } } : undefined) });
    expect(h2.call_task).not.toHaveBeenCalled();
    expect(h2.send_email).toHaveBeenCalledOnce();
    expect(done.status).toBe('succeeded');
  });

  it('StopRun from before() stops with a reason', async () => {
    const out = await run({ before: async () => { throw new StopRun('Prospect replied', 'replied'); } });
    expect(out).toMatchObject({ status: 'stopped', stopReason: 'replied', error: 'Prospect replied' });
  });

  it('beforeAction throwing a may-have-run error is logged uncertain', async () => {
    const out = await run({ beforeAction: async () => { throw new ActionError('Worker interrupted mid-send', false, { mayHaveRun: true }); } });
    expect(out).toMatchObject({ status: 'failed', retryable: false, cursor: 'e1' });
    expect(out.steps.at(-1)?.status).toBe('uncertain');
  });

  it('conditions read replied and lastTask from lead.extra', () => {
    const lead = engineLead({ extra: { replied: 'true', lastTask: 'overdue' } });
    expect(evaluateConditions({ combinator: 'and', rules: [{ field: 'replied', operator: 'eq', value: true }] } as never, lead, now)).toBe(true);
    expect(evaluateConditions({ combinator: 'and', rules: [{ field: 'replied', operator: 'eq', value: true }] } as never, engineLead(), now)).toBe(false);
    expect(evaluateConditions({ combinator: 'and', rules: [{ field: 'lastTask', operator: 'eq', value: 'overdue' }] } as never, lead, now)).toBe(true);
  });
});
