import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    repo: {
      list: fn(), get: fn(), create: fn(), update: fn(), setStatus: fn(), publish: fn(), versions: fn(), version: fn(),
      softDelete: fn(), activeRulesFor: fn(), hasOwningRule: fn(), enqueue: fn(), claim: fn(), claimStep: fn(),
      completedNodes: fn(), approvedNodes: fn(), logStep: fn(), finish: fn(), decideApproval: fn(), retry: fn(),
      getExecution: fn(), history: fn(), logs: fn(), stats: fn(), currentLead: fn(), leadsForSchedule: fn(),
      dueFollowUps: fn(), publisherTenant: fn(), member: fn(), upsertJob: fn(), claimJob: fn(), finishJob: fn(),
      cancelJobsForRule: fn(),
    },
    handlers: { notify: vi.fn(), create_task: vi.fn() } as Record<string, ReturnType<typeof vi.fn>>,
    build: vi.fn(),
    createSystem: vi.fn(),
  };
});
vi.mock('@/repositories/automation.repository', () => ({ AutomationRepository: m.repo }));
vi.mock('@/services/automation-actions', () => ({ buildActionHandlers: m.build }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { createSystem: m.createSystem } }));

import { AutomationService as S } from '@/services/automation.service';
import type { AutomationGraph, AutomationRuleDTO } from '@/models/automation';
import { engineLead } from './automation-fixtures';

const admin = { workspaceId: 'w1', userId: 'admin', email: 'a@x.test', role: 'ADMIN' } as never;
const viewer = { workspaceId: 'w1', userId: 'v', email: 'v@x.test', role: 'VIEWER' } as never;
const p = { x: 0, y: 0 };
const graph: AutomationGraph = {
  nodes: [
    { id: 't', type: 'lead.created', position: p, config: {} },
    { id: 'n', type: 'notify', position: p, config: { recipient: 'owner', title: 'New lead' } },
    { id: 'd', type: 'delay', position: p, config: { amount: 1, unit: 'days' } },
    { id: 'k', type: 'create_task', position: p, config: { title: 'Call', dueInDays: 0, assignee: 'owner' } },
  ],
  edges: [{ id: '1', source: 't', target: 'n' }, { id: '2', source: 'n', target: 'd' }, { id: '3', source: 'd', target: 'k' }],
};
const input = { name: 'Rule', reentry: { mode: 'once' as const }, graph };
const rule = (over: Partial<AutomationRuleDTO> = {}): AutomationRuleDTO => ({
  id: 'r1', workspaceId: 'w1', name: 'Rule', description: null, status: 'active', trigger: 'lead.created', graph,
  reentry: { mode: 'once' }, meta: {}, publishedVersion: 2, publishedById: 'admin', createdById: 'admin', revision: 3,
  createdAt: '', updatedAt: '', ...over,
});
const claim = (over = {}) => ({
  id: 'x1', workspaceId: 'w1', ruleId: 'r1', version: 2, eventKey: 'lead:l1', leadId: 'l1', status: 'running',
  cursor: null, attempts: 0, depth: 0, causedBy: null, approvals: [], leaseUntil: '2026-12-11T12:05:00.000Z',
  payload: { trigger: 'lead.created', lead: engineLead() }, ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  m.build.mockReturnValue(m.handlers);
  m.handlers.notify.mockResolvedValue({ status: 'succeeded', message: 'sent' });
  m.handlers.create_task.mockResolvedValue({ status: 'succeeded', message: 'task' });
  m.repo.get.mockResolvedValue(rule());
  m.repo.version.mockResolvedValue({ ruleId: 'r1', version: 2, graph });
  m.repo.publisherTenant.mockResolvedValue(admin);
  m.repo.currentLead.mockResolvedValue(engineLead());
  m.repo.completedNodes.mockResolvedValue(new Set());
  m.repo.approvedNodes.mockReturnValue(new Set());
  m.repo.claimStep.mockResolvedValue(true);
  m.repo.finish.mockResolvedValue(true);
  m.repo.claimJob.mockResolvedValue(null);
  m.repo.dueFollowUps.mockResolvedValue([]);
  m.repo.claim.mockResolvedValue(null);
  m.repo.activeRulesFor.mockResolvedValue([]);
  m.repo.create.mockImplementation(async (_w: string, _u: string, i: typeof input, trigger: string) => rule({ ...i, trigger: trigger as never, status: 'draft' }));
});

describe('rule lifecycle', () => {
  it('a VIEWER cannot create; an ADMIN can and the trigger is derived from the graph', async () => {
    await expect(S.create(viewer, input)).rejects.toMatchObject({ statusCode: 403 });
    await S.create(admin, input);
    expect(m.repo.create).toHaveBeenCalledWith('w1', 'admin', expect.objectContaining({ name: 'Rule' }), 'lead.created');
  });

  it('activating an invalid graph is a 400 listing the problems', async () => {
    m.repo.get.mockResolvedValueOnce(rule({ status: 'draft', graph: { nodes: graph.nodes, edges: [] } }));
    await expect(S.activate(admin, 'r1', 3)).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('not connected') });
    expect(m.repo.publish).not.toHaveBeenCalled();
  });

  it('activate publishes and schedules the next run for a schedule trigger', async () => {
    const scheduled: AutomationGraph = {
      nodes: [{ id: 't', type: 'schedule', position: p, config: { schedule: { frequency: 'daily', time: '09:00', weekdays: [], timezone: 'UTC' } } }, graph.nodes[1]],
      edges: [{ id: '1', source: 't', target: 'n' }],
    };
    m.repo.get.mockResolvedValueOnce(rule({ status: 'draft', trigger: 'schedule', graph: scheduled })).mockResolvedValue(rule({ trigger: 'schedule', graph: scheduled }));
    m.repo.publish.mockResolvedValue(1);
    await S.activate(admin, 'r1', 3);
    expect(m.repo.publish).toHaveBeenCalledWith('w1', 'r1', 'admin', 3);
    expect(m.repo.upsertJob).toHaveBeenCalledWith('w1', 'automation.schedule', expect.stringMatching(/^schedule:r1:/), expect.any(Date), { ruleId: 'r1', version: 1 });
  });

  it('pause cancels pending schedule jobs; duplicate creates a draft copy', async () => {
    m.repo.setStatus.mockResolvedValue(rule({ status: 'paused' }));
    await S.pause(admin, 'r1', 3);
    expect(m.repo.cancelJobsForRule).toHaveBeenCalledWith('w1', 'r1');
    await S.duplicate(admin, 'r1');
    expect(m.repo.create).toHaveBeenLastCalledWith('w1', 'admin', expect.objectContaining({ name: 'Copy of Rule' }), 'lead.created');
  });
});

describe('emit', () => {
  const event = { workspaceId: 'w1', trigger: 'lead.created' as const, lead: engineLead(), occurredAt: '2026-12-11T12:00:00.000Z' };
  it('enqueues matching active rules with the published version', async () => {
    m.repo.activeRulesFor.mockResolvedValue([{ ...rule(), publishedGraph: graph }]);
    m.repo.enqueue.mockResolvedValue('x1');
    expect(await S.emit(event)).toMatchObject({ owned: true, enqueued: 1 });
    expect(m.repo.enqueue).toHaveBeenCalledWith(expect.objectContaining({ ruleId: 'r1', version: 2, eventKey: 'lead:l1', depth: 0 }));
  });
  it('skips a loop-blocked rule', async () => {
    m.repo.activeRulesFor.mockResolvedValue([{ ...rule(), publishedGraph: graph }]);
    await S.emit({ ...event, causedBy: { executionId: 'x0', ruleId: 'r1', chain: ['r1'], depth: 1 } });
    expect(m.repo.enqueue).not.toHaveBeenCalled();
  });
  it('returns owned:false when the schema is missing, owned:true on other failures', async () => {
    m.repo.activeRulesFor.mockRejectedValueOnce({ code: 'P2010', meta: { code: '42P01' } });
    expect(await S.emit(event)).toMatchObject({ owned: false });
    m.repo.activeRulesFor.mockRejectedValueOnce(new Error('timeout'));
    expect(await S.emit(event)).toMatchObject({ owned: true });
  });
});

describe('dispatch', () => {
  it('runs a claimed execution until the delay and records steps', async () => {
    m.repo.claim.mockResolvedValueOnce(claim()).mockResolvedValueOnce(null);
    const out = await S.dispatch();
    expect(out.processed).toBe(1);
    expect(m.handlers.notify).toHaveBeenCalledOnce();
    expect(m.build).toHaveBeenCalledWith(expect.objectContaining({ causedBy: { executionId: 'x1', ruleId: 'r1', chain: ['r1'], depth: 1 } }));
    expect(m.repo.finish).toHaveBeenCalledWith(expect.objectContaining({ id: 'x1' }), expect.objectContaining({ status: 'waiting', cursor: 'k', resumeAt: expect.any(Date) }));
    expect(m.repo.logStep).toHaveBeenCalledWith('x1', expect.objectContaining({ nodeId: 'n', status: 'succeeded' }));
  });

  it('waiting resumes at the cursor', async () => {
    m.repo.claim.mockResolvedValueOnce(claim({ cursor: 'k' })).mockResolvedValueOnce(null);
    await S.dispatch();
    expect(m.handlers.notify).not.toHaveBeenCalled();
    expect(m.handlers.create_task).toHaveBeenCalledOnce();
    expect(m.repo.finish).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'succeeded' }));
  });

  it('a retryable failure backs off; the third failure is final', async () => {
    const { ActionError } = await import('@/lib/automation/interpreter');
    m.handlers.notify.mockRejectedValue(new ActionError('busy', true));
    m.repo.claim.mockResolvedValueOnce(claim()).mockResolvedValueOnce(null);
    await S.dispatch();
    expect(m.repo.finish).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ status: 'failed', retryable: true, cursor: 'n', resumeAt: expect.any(Date) }));
    m.repo.claim.mockResolvedValueOnce(claim({ attempts: 2, cursor: 'n' })).mockResolvedValueOnce(null);
    await S.dispatch();
    expect(m.repo.finish).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ status: 'failed', retryable: false }));
  });

  it('a deleted lead or a departed publisher is skipped', async () => {
    m.repo.currentLead.mockResolvedValueOnce(null);
    m.repo.claim.mockResolvedValueOnce(claim()).mockResolvedValueOnce(null);
    await S.dispatch();
    expect(m.repo.finish).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ status: 'skipped', error: 'Lead no longer exists' }));
    m.repo.publisherTenant.mockResolvedValueOnce(null);
    m.repo.claim.mockResolvedValueOnce(claim()).mockResolvedValueOnce(null);
    await S.dispatch();
    expect(m.repo.finish).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ status: 'skipped', error: expect.stringContaining('publisher') }));
  });

  it('a publisher who is no longer an administrator cannot keep acting through the rule', async () => {
    m.repo.publisherTenant.mockResolvedValueOnce({ ...(admin as object), role: 'SALES_REP' } as never);
    m.repo.claim.mockResolvedValueOnce(claim()).mockResolvedValueOnce(null);
    await S.dispatch();
    expect(m.handlers.notify).not.toHaveBeenCalled();
    expect(m.repo.finish).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ status: 'skipped', error: expect.stringContaining('administrator') }));
  });

  it('awaiting approval notifies the publisher', async () => {
    const gated: AutomationGraph = {
      nodes: [graph.nodes[0], { id: 'mail', type: 'send_email', position: p, config: { provider: 'gmail', subject: 's', body: 'b', requireApproval: true } }],
      edges: [{ id: '1', source: 't', target: 'mail' }],
    };
    m.repo.version.mockResolvedValueOnce({ ruleId: 'r1', version: 2, graph: gated });
    m.repo.claim.mockResolvedValueOnce(claim()).mockResolvedValueOnce(null);
    m.createSystem.mockResolvedValue({});
    await S.dispatch();
    expect(m.repo.finish).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ status: 'awaiting_approval', cursor: 'mail' }));
    expect(m.createSystem).toHaveBeenCalledWith('w1', 'admin', expect.objectContaining({ eventKey: 'automation-approval:x1:mail' }));
  });

  it('runs due schedule jobs over workspace leads and schedules the next occurrence', async () => {
    const scheduled: AutomationGraph = {
      nodes: [{ id: 't', type: 'schedule', position: p, config: { schedule: { frequency: 'daily', time: '09:00', weekdays: [], timezone: 'UTC' } } }, graph.nodes[1]],
      edges: [{ id: '1', source: 't', target: 'n' }],
    };
    m.repo.claimJob.mockResolvedValueOnce({ id: 'j1', workspaceId: 'w1', kind: 'automation.schedule', runAt: '2026-12-11T09:00:00.000Z', payload: { ruleId: 'r1', version: 2 } }).mockResolvedValueOnce(null);
    m.repo.get.mockResolvedValue(rule({ trigger: 'schedule', graph: scheduled }));
    m.repo.version.mockResolvedValue({ ruleId: 'r1', version: 2, graph: scheduled });
    m.repo.leadsForSchedule.mockResolvedValue(['l1', 'l2']);
    m.repo.enqueue.mockResolvedValue('x');
    const out = await S.dispatch();
    expect(out.jobs).toBe(1);
    expect(m.repo.enqueue).toHaveBeenCalledTimes(2);
    expect(m.repo.upsertJob).toHaveBeenCalledWith('w1', 'automation.schedule', 'schedule:r1:2026-12-12T09:00:00.000Z', new Date('2026-12-12T09:00:00.000Z'), { ruleId: 'r1', version: 2 });
    expect(m.repo.finishJob).toHaveBeenCalledWith('j1', 'succeeded');
  });
});

describe('test run, approvals', () => {
  it('testRun simulates without writing', async () => {
    m.repo.get.mockResolvedValueOnce(rule({ status: 'draft' }));
    const out = await S.testRun(admin, 'r1', 'l1');
    expect(out.status).toBe('succeeded');
    expect(m.build).toHaveBeenCalled();
    for (const write of ['enqueue', 'finish', 'logStep', 'claimStep', 'publish', 'update'] as const) expect(m.repo[write]).not.toHaveBeenCalled();
  });
  it('approve and reject go through the repository; viewers cannot', async () => {
    await expect(S.decide(viewer, 'x1', 'mail', true)).rejects.toMatchObject({ statusCode: 403 });
    await S.decide(admin, 'x1', 'mail', false);
    expect(m.repo.decideApproval).toHaveBeenCalledWith('w1', 'x1', 'mail', false, { id: 'admin', email: 'a@x.test' });
  });
});
