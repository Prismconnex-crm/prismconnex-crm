import { describe, expect, it, vi } from 'vitest';
import type { AutomationGraph, AutomationNode } from '@/models/automation';
import { ActionError, runGraph, type ActionHandlers } from '@/lib/automation/interpreter';
import { engineLead } from './automation-fixtures';

const p = { x: 0, y: 0 };
const now = new Date('2026-12-11T12:00:00.000Z');
const n = (node: Partial<AutomationNode> & Pick<AutomationNode, 'id' | 'type'>) => ({ position: p, config: {}, ...node }) as AutomationNode;

// trigger → condition(score>=50) → yes: notify → delay 3d → task ; no: change_status
const graph: AutomationGraph = {
  nodes: [
    n({ id: 't', type: 'lead.created' }),
    n({ id: 'c', type: 'condition', config: { combinator: 'and', rules: [{ field: 'score', operator: 'gte', value: 50 }] } }),
    n({ id: 'notify', type: 'notify', config: { recipient: 'owner', title: 'Hot' } }),
    n({ id: 'wait', type: 'delay', config: { amount: 3, unit: 'days' } }),
    n({ id: 'task', type: 'create_task', config: { title: 'Call', dueInDays: 0, assignee: 'owner' } }),
    n({ id: 'cold', type: 'change_status', config: { status: 'NURTURING' } }),
  ],
  edges: [
    { id: '1', source: 't', target: 'c' },
    { id: '2', source: 'c', target: 'notify', branch: 'yes' },
    { id: '3', source: 'c', target: 'cold', branch: 'no' },
    { id: '4', source: 'notify', target: 'wait' },
    { id: '5', source: 'wait', target: 'task' },
  ],
};

const ok = () => vi.fn(async () => ({ status: 'succeeded' as const, message: 'done' }));
function handlers() {
  return { notify: ok(), create_task: ok(), change_status: ok(), send_email: ok() };
}
const base = (h: ActionHandlers, over: Partial<Parameters<typeof runGraph>[0]> = {}) => runGraph({
  graph, startAt: 't', lead: engineLead(), completed: new Set(), approved: new Set(),
  handlers: h, executionId: 'x1', simulate: false, now, ...over,
});

describe('runGraph', () => {
  it('branches on condition and delay returns waiting with resumeAt = now + 3 days', async () => {
    const h = handlers();
    const out = await base(h);
    expect(h.notify).toHaveBeenCalledOnce();
    expect(h.change_status).not.toHaveBeenCalled();
    expect(out.status).toBe('waiting');
    expect(out.cursor).toBe('task');
    expect(out.resumeAt?.toISOString()).toBe('2026-12-14T12:00:00.000Z');
    expect(out.steps.map((s) => [s.nodeId, s.status])).toEqual([['c', 'branch'], ['notify', 'succeeded'], ['wait', 'waiting']]);
  });

  it('takes the no path when the condition fails', async () => {
    const h = handlers();
    const out = await base(h, { lead: engineLead({ score: 10 }) });
    expect(h.change_status).toHaveBeenCalledOnce();
    expect(out.status).toBe('succeeded');
  });

  it('starting at the node after a delay continues', async () => {
    const h = handlers();
    const out = await base(h, { startAt: 'task' });
    expect(h.create_task).toHaveBeenCalledOnce();
    expect(h.notify).not.toHaveBeenCalled();
    expect(out).toMatchObject({ status: 'succeeded', cursor: null });
  });

  it('requireApproval action without approval waits for approval; approval lets it run', async () => {
    const g: AutomationGraph = {
      nodes: [n({ id: 't', type: 'lead.created' }), n({ id: 'mail', type: 'send_email', config: { provider: 'gmail', subject: 's', body: 'b', requireApproval: true } })],
      edges: [{ id: '1', source: 't', target: 'mail' }],
    };
    const h = handlers();
    const waiting = await base(h, { graph: g });
    expect(waiting).toMatchObject({ status: 'awaiting_approval', cursor: 'mail' });
    expect(h.send_email).not.toHaveBeenCalled();
    const approved = await base(h, { graph: g, startAt: 'mail', approved: new Set(['mail']) });
    expect(approved.status).toBe('succeeded');
    expect(h.send_email).toHaveBeenCalledOnce();
  });

  it('a completed node is not re-executed, and beforeAction=false skips the handler', async () => {
    const h = handlers();
    await base(h, { startAt: 'task', completed: new Set(['task']) });
    expect(h.create_task).not.toHaveBeenCalled();
    const h2 = handlers();
    const out = await base(h2, { startAt: 'task', beforeAction: async () => false });
    expect(h2.create_task).not.toHaveBeenCalled();
    expect(out.status).toBe('succeeded');
  });

  it('stop ends with stopped', async () => {
    const g: AutomationGraph = {
      nodes: [n({ id: 't', type: 'lead.created' }), n({ id: 's', type: 'stop' })],
      edges: [{ id: '1', source: 't', target: 's' }],
    };
    expect((await base(handlers(), { graph: g })).status).toBe('stopped');
  });

  it('a retryable ActionError fails at the failing node', async () => {
    const h = handlers();
    h.notify.mockRejectedValueOnce(new ActionError('Mailbox busy', true));
    const out = await base(h);
    expect(out).toMatchObject({ status: 'failed', retryable: true, cursor: 'notify', error: 'Mailbox busy' });
  });

  it('an unexpected error is non-retryable and its message is not leaked', async () => {
    const h = handlers();
    h.notify.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.1 password=x'));
    const out = await base(h);
    expect(out).toMatchObject({ status: 'failed', retryable: false });
    expect(out.error).not.toContain('password');
  });

  it('simulate passes simulate:true and never waits', async () => {
    const h = handlers();
    const out = await base(h, { simulate: true });
    expect(h.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ simulate: true }));
    expect(h.create_task).toHaveBeenCalledOnce();
    expect(out.status).toBe('succeeded');
    expect(out.steps.find((s) => s.nodeId === 'wait')?.status).toBe('waiting');
  });

  it('a missing handler fails without retry', async () => {
    const out = await base({ notify: ok() });
    // change path not taken; notify ok, delay waits — use a graph whose next action has no handler
    expect(out.status).toBe('waiting');
    const out2 = await base({}, { startAt: 'task' });
    expect(out2).toMatchObject({ status: 'failed', retryable: false, cursor: 'task' });
  });
  it('a leadPatch from an action is visible to a later condition', async () => {
    const g: AutomationGraph = {
      nodes: [
        n({ id: 't', type: 'lead.created' }),
        n({ id: 's', type: 'score_lead', config: { base: 0, rules: [] } }),
        n({ id: 'c', type: 'condition', config: { combinator: 'and', rules: [{ field: 'score', operator: 'gte', value: 80 }] } }),
        n({ id: 'hot', type: 'notify', config: { recipient: 'owner', title: 'Hot' } }),
        n({ id: 'cold', type: 'change_status', config: { status: 'NURTURING' } }),
      ],
      edges: [
        { id: '1', source: 't', target: 's' }, { id: '2', source: 's', target: 'c' },
        { id: '3', source: 'c', target: 'hot', branch: 'yes' }, { id: '4', source: 'c', target: 'cold', branch: 'no' },
      ],
    };
    const h = { ...handlers(), score_lead: vi.fn(async () => ({ status: 'succeeded' as const, message: 'scored', leadPatch: { score: 90 } })) };
    await base(h, { graph: g, lead: engineLead({ score: 10 }) });
    expect(h.notify).toHaveBeenCalledOnce();
    expect(h.change_status).not.toHaveBeenCalled();
  });
  it('an action that may have happened is logged uncertain, never failed', async () => {
    const h = handlers();
    h.notify.mockRejectedValueOnce(new ActionError('Send result is uncertain', false, { mayHaveRun: true }));
    const out = await base(h);
    expect(out).toMatchObject({ status: 'failed', retryable: false });
    expect(out.steps.at(-1)).toMatchObject({ nodeId: 'notify', status: 'uncertain' });
  });
});
