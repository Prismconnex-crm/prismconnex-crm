import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  db: { $queryRaw: vi.fn(), $executeRaw: vi.fn() },
  createSystem: vi.fn(),
  sender: vi.fn(), send: vi.fn(),
  sendToEndpoint: vi.fn(),
  leadUpdate: vi.fn(), convert: vi.fn(), leadCtor: vi.fn(),
  repo: { member: vi.fn(), assignableMembers: vi.fn(), advanceRoundRobin: vi.fn() },
  enrollLead: vi.fn(), stopByEmail: vi.fn(),
}));
vi.mock('@/lib/db/prisma', () => ({ prisma: m.db }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { createSystem: m.createSystem } }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { sender: m.sender, send: m.send } }));
vi.mock('@/services/webhook.service', () => ({ WebhookService: class { sendToEndpoint = m.sendToEndpoint; } }));
vi.mock('@/services/lead.service', () => ({
  LeadService: class {
    constructor(...args: unknown[]) { m.leadCtor(...args); }
    update = m.leadUpdate;
    convertToDeal = m.convert;
  },
}));
vi.mock('@/repositories/automation.repository', () => ({ AutomationRepository: m.repo }));
vi.mock('@/services/sequence-graph.service', () => ({ SequenceGraphService: { enrollLead: m.enrollLead } }));
vi.mock('@/repositories/sequence-graph.repository', () => ({ SequenceGraphRepository: { stopByEmail: m.stopByEmail } }));

import { buildActionHandlers } from '@/services/automation-actions';
import { ActionError } from '@/lib/automation/interpreter';
import { BadRequestError, NotFoundError } from '@/lib/http/errors';
import type { AutomationNode } from '@/models/automation';
import { engineLead } from './automation-fixtures';

const tenant = { workspaceId: 'w1', userId: 'admin', email: 'admin@x.test', role: 'ADMIN' } as never;
const rule = { id: 'r1', workspaceId: 'w1', name: 'Rule' } as never;
const causedBy = { executionId: 'x1', ruleId: 'r1', chain: ['r1'], depth: 1 };
const h = () => buildActionHandlers({ tenant, rule, causedBy });
const ctx = (over = {}) => ({ lead: engineLead(), executionId: 'x1', simulate: false, ...over });
const node = (type: AutomationNode['type'], config: object, id = 'n1') => ({ id, type, position: { x: 0, y: 0 }, config }) as AutomationNode;

beforeEach(() => {
  vi.resetAllMocks();
  m.db.$queryRaw.mockResolvedValue([]);
  m.db.$executeRaw.mockResolvedValue(1);
  m.createSystem.mockResolvedValue({ id: 'notif' });
  m.sender.mockResolvedValue({ id: 'conn' });
  m.send.mockResolvedValue(undefined);
  m.repo.member.mockResolvedValue({ userId: 'u2', email: 'rep@x.test', name: 'Rep', role: 'SALES_REP' });
});

describe('simulate mode', () => {
  it('describes every action without side effects', async () => {
    const handlers = h();
    const cases: [AutomationNode['type'], object][] = [
      ['notify', { recipient: 'owner', title: 'Hi' }],
      ['send_email', { provider: 'gmail', subject: 'Hi {{FirstName}}', body: 'Body' }],
      ['create_task', { title: 'Call', dueInDays: 1, assignee: 'owner' }],
      ['change_status', { status: 'QUALIFIED' }],
      ['create_deal', { dealName: '{{CompanyName}} deal', amount: 100 }],
      ['webhook', { endpointId: 'wh1' }],
    ];
    for (const [type, config] of cases) {
      const result = await handlers[type as 'notify']!(node(type, config), ctx({ simulate: true }));
      expect(result.message).toMatch(/^Would /);
    }
    expect(m.createSystem).not.toHaveBeenCalled();
    expect(m.send).not.toHaveBeenCalled();
    expect(m.db.$executeRaw).not.toHaveBeenCalled();
    expect(m.leadUpdate).not.toHaveBeenCalled();
    expect(m.convert).not.toHaveBeenCalled();
    expect(m.sendToEndpoint).not.toHaveBeenCalled();
  });
});

describe('notify', () => {
  it('notifies the owner with a per-step event key', async () => {
    const r = await h().notify!(node('notify', { recipient: 'owner', title: 'Hot lead {{FirstName}}' }), ctx());
    expect(r.status).toBe('succeeded');
    expect(m.createSystem).toHaveBeenCalledWith('w1', 'u1', expect.objectContaining({ eventKey: 'automation:x1:n1', title: 'Hot lead Ana', href: '/app/leads?leadId=l1' }));
  });
  it('skips when the lead has no owner, or when preferences block it', async () => {
    expect((await h().notify!(node('notify', { recipient: 'owner', title: 'x' }), ctx({ lead: engineLead({ ownerId: null }) }))).status).toBe('skipped');
    m.createSystem.mockResolvedValueOnce(null);
    expect((await h().notify!(node('notify', { recipient: 'owner', title: 'x' }), ctx())).status).toBe('skipped');
  });
});

describe('send_email', () => {
  const mail = node('send_email', { provider: 'gmail', subject: 'Hi {{FirstName}}', body: 'See you at {{EventName}}', fallbacks: { EventName: 'the show' } });
  it('sends through the publisher mailbox with rendered text', async () => {
    await h().send_email!(mail, ctx());
    expect(m.sender).toHaveBeenCalledWith(tenant, 'gmail');
    expect(m.send).toHaveBeenCalledWith(tenant, 'gmail', 'ana@acme.test', { subject: 'Hi Ana', body: 'See you at the show' });
  });
  it('a missing variable is a non-retryable error that sends nothing', async () => {
    const bad = node('send_email', { provider: 'gmail', subject: 'Hi', body: '{{EventName}}' });
    await expect(h().send_email!(bad, ctx())).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('EventName') });
    expect(m.send).not.toHaveBeenCalled();
  });
  it('skips a suppressed address and a lead without email', async () => {
    m.db.$queryRaw.mockResolvedValueOnce([{ email: 'ana@acme.test' }]);
    expect((await h().send_email!(mail, ctx())).status).toBe('skipped');
    expect((await h().send_email!(mail, ctx({ lead: engineLead({ email: null }) }))).status).toBe('skipped');
    expect(m.send).not.toHaveBeenCalled();
  });
  it('rate_limited is retryable; any other send error is final', async () => {
    m.send.mockRejectedValueOnce(Object.assign(new Error('429'), { code: 'rate_limited' }));
    await expect(h().send_email!(mail, ctx())).rejects.toMatchObject({ retryable: true });
    m.send.mockRejectedValueOnce(new Error('socket hang up'));
    await expect(h().send_email!(mail, ctx())).rejects.toMatchObject({ retryable: false, mayHaveRun: true, message: expect.stringContaining('uncertain') });
  });
  it('a disconnected mailbox is a final, explained failure', async () => {
    m.sender.mockRejectedValueOnce(new BadRequestError('Connect this mailbox in Integrations'));
    await expect(h().send_email!(mail, ctx())).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('Connect this mailbox') });
  });
});

describe('internal_email', () => {
  it('emails the chosen member', async () => {
    await h().internal_email!(node('internal_email', { provider: 'outlook', recipient: 'user', userId: 'u2', subject: 'Lead {{FullName}}', body: 'b' }), ctx());
    expect(m.send).toHaveBeenCalledWith(tenant, 'outlook', 'rep@x.test', { subject: 'Lead Ana Ruiz', body: 'b' });
  });
});

describe('create_task', () => {
  it('uses a deterministic id; a duplicate insert counts as done', async () => {
    const t = node('create_task', { title: 'Call {{FirstName}}', dueInDays: 2, assignee: 'owner' });
    expect((await h().create_task!(t, ctx())).status).toBe('succeeded');
    const values = m.db.$executeRaw.mock.calls[0].slice(1);
    expect(values).toContain('auto_x1_n1');
    expect(values).toContain('Call Ana');
    expect(values).toContain('automation');
    m.db.$executeRaw.mockResolvedValueOnce(0);
    expect((await h().create_task!(t, ctx())).message).toMatch(/already/);
  });
});

describe('lead changes', () => {
  it('change_status goes through LeadService with the causal chain', async () => {
    await h().change_status!(node('change_status', { status: 'QUALIFIED' }), ctx());
    expect(m.leadCtor).toHaveBeenCalledWith(tenant, causedBy);
    expect(m.leadUpdate).toHaveBeenCalledWith('l1', { status: 'QUALIFIED' });
  });
  it('round-robin assignment picks the next member', async () => {
    m.repo.assignableMembers.mockResolvedValue(['u1', 'u2']);
    m.repo.advanceRoundRobin.mockResolvedValue('u2');
    await h().assign_lead!(node('assign_lead', { mode: 'round_robin' }), ctx());
    expect(m.repo.advanceRoundRobin).toHaveBeenCalledWith('w1', 'r1', ['u1', 'u2']);
    expect(m.leadUpdate).toHaveBeenCalledWith('l1', { ownerId: 'u2' });
  });
  it('score_lead adds matching rule points and clamps to 0..100', async () => {
    await h().score_lead!(node('score_lead', { base: 40, rules: [
      { conditions: { combinator: 'and', rules: [{ field: 'source', operator: 'eq', value: 'EVENT' }] }, points: 50 },
      { conditions: { combinator: 'and', rules: [{ field: 'hasEmail', operator: 'eq', value: true }] }, points: 30 },
      { conditions: { combinator: 'and', rules: [{ field: 'status', operator: 'eq', value: 'LOST' }] }, points: -90 },
    ] }), ctx());
    expect(m.leadUpdate).toHaveBeenCalledWith('l1', { score: 100 });
  });
  it('update_lead sets allowlisted fields and the follow-up date', async () => {
    await h().update_lead!(node('update_lead', { fields: { jobTitle: 'CTO', followUpInDays: 3 } }), ctx());
    expect(m.leadUpdate).toHaveBeenCalledWith('l1', expect.objectContaining({ jobTitle: 'CTO', nextFollowUpAt: expect.any(Date) }));
  });
  it('a deleted lead is a final failure', async () => {
    m.leadUpdate.mockRejectedValueOnce(new NotFoundError('Lead not found'));
    const err = await h().change_status!(node('change_status', { status: 'QUALIFIED' }), ctx()).catch((e) => e);
    expect(err).toBeInstanceOf(ActionError);
    expect(err).toMatchObject({ retryable: false, message: 'Lead no longer exists' });
  });
});

describe('create_deal and webhook', () => {
  it('converts with a rendered name; an already-converted lead is skipped', async () => {
    m.convert.mockResolvedValueOnce({ id: 'd1' });
    const d = node('create_deal', { dealName: '{{CompanyName}} – event', amount: 5000 });
    expect((await h().create_deal!(d, ctx())).status).toBe('succeeded');
    expect(m.convert).toHaveBeenCalledWith('l1', { dealName: 'Acme GmbH – event', amount: 5000 });
    m.convert.mockRejectedValueOnce(new BadRequestError('Lead is already converted'));
    expect((await h().create_deal!(d, ctx())).status).toBe('skipped');
  });
  it('a failed webhook delivery is retryable', async () => {
    m.sendToEndpoint.mockResolvedValueOnce({ status: 'SUCCEEDED' });
    expect((await h().webhook!(node('webhook', { endpointId: 'wh1' }), ctx())).status).toBe('succeeded');
    expect(m.sendToEndpoint).toHaveBeenCalledWith('wh1', 'automation.action', expect.objectContaining({ ruleId: 'r1' }));
    m.sendToEndpoint.mockResolvedValueOnce({ status: 'FAILED', errorMessage: 'HTTP 500' });
    await expect(h().webhook!(node('webhook', { endpointId: 'wh1' }), ctx())).rejects.toMatchObject({ retryable: true });
  });

  it('enroll in sequence adds the lead; inactive or missing sequences are explained', async () => {
    m.enrollLead.mockResolvedValueOnce({ added: 1, skipped: [] });
    const lead = engineLead({ email: 'ana@x.test' });
    await expect(h().enroll_sequence!(node('enroll_sequence', { sequenceId: 's1' }), ctx({ lead }))).resolves.toMatchObject({ status: 'succeeded' });
    expect(m.enrollLead).toHaveBeenCalledWith('w1', 's1', lead);
    m.enrollLead.mockResolvedValueOnce({ added: 0, skipped: [{ email: 'ana@x.test', reason: 'active in another sequence' }] });
    await expect(h().enroll_sequence!(node('enroll_sequence', { sequenceId: 's1' }), ctx({ lead }))).resolves.toMatchObject({ status: 'skipped', message: expect.stringContaining('active in another sequence') });
    m.enrollLead.mockRejectedValueOnce(Object.assign(new Error('Recipients can only be added to an active sequence'), { statusCode: 409 }));
    await expect(h().enroll_sequence!(node('enroll_sequence', { sequenceId: 's1' }), ctx({ lead }))).resolves.toMatchObject({ status: 'skipped', message: expect.stringContaining('active') });
    m.enrollLead.mockRejectedValueOnce(new NotFoundError('Sequence not found'));
    await expect(h().enroll_sequence!(node('enroll_sequence', { sequenceId: 's1' }), ctx({ lead }))).rejects.toMatchObject({ retryable: false });
  });

  it('remove from sequence stops the lead by email; simulate only describes', async () => {
    m.stopByEmail.mockResolvedValueOnce(1);
    await expect(h().remove_from_sequence!(node('remove_from_sequence', { sequenceId: 's1' }), ctx({ lead: engineLead({ email: 'ana@x.test' }) }))).resolves.toMatchObject({ status: 'succeeded' });
    expect(m.stopByEmail).toHaveBeenCalledWith('w1', 's1', 'ana@x.test', expect.stringContaining('automation'));
    await expect(h().enroll_sequence!(node('enroll_sequence', { sequenceId: 's1' }), ctx({ simulate: true }))).resolves.toMatchObject({ message: expect.stringMatching(/^Would/) });
    expect(m.enrollLead).not.toHaveBeenCalled();
  });
});
