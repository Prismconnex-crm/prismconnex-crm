import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  repo: {
    claim: vi.fn(), version: vi.fn(), completedNodes: vi.fn(), claimStep: vi.fn(), attempts: vi.fn(), logSteps: vi.fn(),
    finish: vi.fn(), sentToday: vi.fn(), isSuppressed: vi.fn(), createTask: vi.fn(), task: vi.fn(),
  },
  ownerTenant: vi.fn(), currentLead: vi.fn(), sender: vi.fn(), send: vi.fn(), reply: vi.fn(), notify: vi.fn(),
  member: vi.fn(),
}));
vi.mock('@/repositories/sequence-graph.repository', () => ({ SequenceGraphRepository: m.repo }));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: { ownerTenant: m.ownerTenant } }));
vi.mock('@/repositories/automation.repository', () => ({ AutomationRepository: { currentLead: m.currentLead } }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { sender: m.sender, send: m.send } }));
vi.mock('@/services/gmail-integration.service', () => ({ GmailIntegrationService: { hasIncomingSince: m.reply } }));
vi.mock('@/services/outlook-integration.service', () => ({ OutlookIntegrationService: { hasIncomingSince: m.reply } }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { createSystem: m.notify } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { membership: { findFirst: m.member } } }));
import { SequenceGraphRunner } from '@/services/sequence-graph-runner';
import { SEQUENCE_TEMPLATE_GRAPH, linearToGraph } from '@/lib/sequences/graph';
import type { SequenceGraph } from '@/models/sequence-graph';
import { engineLead } from './automation-fixtures';

// Wednesday 2026-12-09 10:00 in Asia/Kolkata = 04:30Z (inside 9–17).
const now = new Date('2026-12-09T04:30:00.000Z');
const settings = { stopOnReply: true, stopOnStatuses: ['CONVERTED', 'LOST'], reenroll: { mode: 'never' }, exclusive: true };
const config = { mode: 'graph', name: 'Seq', ownerId: 'u1', provider: 'gmail', eventName: 'Expo', timezone: 'Asia/Kolkata', startHour: 9, endHour: 17, weekdays: [1, 2, 3, 4, 5], dailyLimit: 50, connectionId: 'c1', senderEmail: 'owner@x.test', settings, revision: 2, publishedVersion: 1 };
const twoEmails = linearToGraph([{ waitDays: 0, subject: 'Hi {{FirstName}}', body: 'Hello from {{EventName}}' }, { waitDays: 2, subject: 'Again', body: 'Body' }]);
function claim(over: Record<string, unknown> = {}, graphCursor = 'start') {
  return {
    sequence: { id: 's1', workspaceId: 'w1', name: 'Seq', status: 'active', updatedAt: '', config },
    recipient: { id: 'r1', sequenceId: 's1', workspaceId: 'w1', data: { kind: 'lead', sourceId: 'l1', email: 'ana@x.test', firstName: 'Ana', companyName: 'Acme' }, status: 'processing', stepIndex: 0, nextAt: '', startedAt: '2026-12-01T00:00:00.000Z', updatedAt: '', note: null, cursor: graphCursor, version: 1, enrollment: 1, context: {}, endedAt: null, ...over },
  };
}
const useGraph = (graph: SequenceGraph, s = settings) => m.repo.version.mockResolvedValue({ graph, settings: s });
const finished = () => m.repo.finish.mock.calls.at(-1)?.[1];

beforeEach(() => {
  vi.resetAllMocks();
  m.ownerTenant.mockResolvedValue({ workspaceId: 'w1', userId: 'u1', email: 'owner@x.test', role: 'SALES_REP' });
  m.currentLead.mockResolvedValue(engineLead({ id: 'l1', fullName: 'Ana Silva', email: 'ana@x.test', status: 'CONTACTED' }));
  m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'owner@x.test' });
  m.send.mockResolvedValue({ id: 'msg' });
  m.reply.mockResolvedValue(false);
  m.repo.completedNodes.mockResolvedValue(new Set());
  m.repo.claimStep.mockResolvedValue('claimed');
  m.repo.sentToday.mockResolvedValue(0);
  m.repo.isSuppressed.mockResolvedValue(false);
  m.repo.attempts.mockResolvedValue(1);
  m.member.mockResolvedValue({ userId: 'u2' });
});

describe('graph sequence runner', () => {
  it('sends the first email personalised and waits for the delay', async () => {
    useGraph(twoEmails);
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).toHaveBeenCalledOnce();
    expect(m.send.mock.calls[0][2]).toBe('ana@x.test');
    expect(m.send.mock.calls[0][3]).toMatchObject({ subject: 'Hi Ana', body: expect.stringContaining('Hello from Expo') });
    expect(m.send.mock.calls[0][3].body).toContain('To stop these follow-ups, reply and let me know.');
    expect(finished()).toMatchObject({ status: 'active', cursor: 'email_2', nextAt: new Date('2026-12-11T04:30:00.000Z') });
    expect(m.repo.logSteps).toHaveBeenCalled();
  });

  it('finishes completed after the last step', async () => {
    useGraph(twoEmails);
    m.repo.completedNodes.mockResolvedValue(new Set(['email_1']));
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.send).toHaveBeenCalledOnce();
    expect(finished()).toMatchObject({ status: 'completed', cursor: null });
  });

  it('a reply stops the sequence before sending and notifies the owner', async () => {
    useGraph(twoEmails);
    m.reply.mockResolvedValue(true);
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'replied', cursor: null });
    expect(m.notify).toHaveBeenCalledWith('w1', 'u1', expect.objectContaining({ eventKey: 'sequence-response:r1:1' }));
  });

  it('with stop-on-reply off, the workflow branches on replied instead', async () => {
    useGraph(SEQUENCE_TEMPLATE_GRAPH(), { ...settings, stopOnReply: false });
    m.reply.mockResolvedValue(true);
    await SequenceGraphRunner.run(claim({}, 'replied') as never, now);
    expect(m.repo.createTask).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'stopped' });
  });

  it('outside sending hours the email waits for the window without sending', async () => {
    useGraph(twoEmails);
    await SequenceGraphRunner.run(claim() as never, new Date('2026-12-09T14:00:00.000Z')); // 19:30 IST
    expect(m.send).not.toHaveBeenCalled();
    expect(m.repo.claimStep).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'active', cursor: 'email_1', nextAt: new Date('2026-12-10T03:30:00.000Z') });
  });

  it('the shared daily sender limit defers by an hour', async () => {
    useGraph(twoEmails);
    m.repo.sentToday.mockResolvedValue(50);
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'active', cursor: 'email_1', nextAt: new Date(now.getTime() + 3_600_000) });
  });

  it('a call task waits for completion, then branches on completed or overdue', async () => {
    useGraph(SEQUENCE_TEMPLATE_GRAPH());
    m.repo.task.mockResolvedValue({ completed: false, dueAt: '2026-12-11T00:00:00.000Z' });
    await SequenceGraphRunner.run(claim({}, 'call') as never, now);
    expect(m.repo.createTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'seq_r1_1_call', ownerId: 'u1', leadId: 'l1', title: expect.stringContaining('Call Ana Silva at') }));
    expect(finished()).toMatchObject({ status: 'active', cursor: 'call', nextAt: new Date(now.getTime() + 15 * 60_000) });

    vi.clearAllMocks();
    m.repo.completedNodes.mockResolvedValue(new Set(['call']));
    m.repo.task.mockResolvedValue({ completed: true, dueAt: null });
    m.repo.claimStep.mockResolvedValue('claimed');
    await SequenceGraphRunner.run(claim({}, 'call') as never, now);
    expect(m.repo.createTask).not.toHaveBeenCalled();
    expect(m.send).toHaveBeenCalledOnce(); // completed → follow-up email
    expect(finished()).toMatchObject({ status: 'completed', context: { lastTask: 'completed' } });

    vi.clearAllMocks();
    m.repo.completedNodes.mockResolvedValue(new Set(['call']));
    m.repo.task.mockResolvedValue({ completed: false, dueAt: '2026-12-08T00:00:00.000Z' });
    m.repo.claimStep.mockResolvedValue('claimed');
    await SequenceGraphRunner.run(claim({}, 'call') as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(m.repo.createTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'seq_r1_1_linkedin', title: expect.stringContaining('LinkedIn') }));
  });

  it('an uncertain send goes to review and is never retried', async () => {
    useGraph(twoEmails);
    m.send.mockRejectedValue(new Error('socket hang up'));
    await SequenceGraphRunner.run(claim() as never, now);
    expect(finished()).toMatchObject({ status: 'review', cursor: 'email_1', note: expect.stringContaining('uncertain') });
  });

  it('a rate-limited send retries with backoff, then goes to review after three attempts', async () => {
    useGraph(twoEmails);
    m.send.mockRejectedValue(Object.assign(new Error('429'), { code: 'rate_limited' }));
    await SequenceGraphRunner.run(claim() as never, now);
    expect(finished()).toMatchObject({ status: 'active', cursor: 'email_1', nextAt: new Date(now.getTime() + 60_000) });
    m.repo.attempts.mockResolvedValue(3);
    await SequenceGraphRunner.run(claim() as never, now);
    expect(finished()).toMatchObject({ status: 'review' });
  });

  it('a worker interrupted mid-send is never resent', async () => {
    useGraph(twoEmails);
    m.repo.claimStep.mockResolvedValue('interrupted');
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'review' });
  });

  it('missing personalisation without a fallback fails the step instead of sending', async () => {
    useGraph(linearToGraph([{ waitDays: 0, subject: 'Hi {{JobTitle}}', body: 'x' }]));
    m.currentLead.mockResolvedValue(engineLead({ id: 'l1', jobTitle: null, email: 'ana@x.test' }));
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'review', note: expect.stringContaining('JobTitle') });
  });

  it('a contact recipient (no lead) runs with snapshot data', async () => {
    useGraph(twoEmails);
    await SequenceGraphRunner.run(claim({ data: { kind: 'contact', sourceId: 'c9', email: 'bo@x.test', firstName: 'Bo', companyName: 'Beta' } }) as never, now);
    expect(m.currentLead).not.toHaveBeenCalled();
    expect(m.send.mock.calls[0][3].subject).toBe('Hi Bo');
  });

  it('stops when the lead is converted or deleted', async () => {
    useGraph(twoEmails);
    m.currentLead.mockResolvedValue(engineLead({ id: 'l1', status: 'CONVERTED' }));
    await SequenceGraphRunner.run(claim() as never, now);
    expect(finished()).toMatchObject({ status: 'stopped', note: expect.stringContaining('CONVERTED') });
    m.currentLead.mockResolvedValue(null);
    await SequenceGraphRunner.run(claim() as never, now);
    expect(finished()).toMatchObject({ status: 'stopped', note: expect.stringContaining('deleted') });
    expect(m.send).not.toHaveBeenCalled();
  });

  it('a changed sender or a step missing from the pinned version goes to review', async () => {
    useGraph(twoEmails);
    m.sender.mockResolvedValue({ id: 'other', accountEmail: 'new@x.test' });
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'review', note: expect.stringContaining('sender changed') });
    await SequenceGraphRunner.run(claim({}, 'ghost') as never, now);
    expect(finished()).toMatchObject({ status: 'review', note: expect.stringContaining('no longer exists') });
  });

  it('a suppressed address stops the run', async () => {
    useGraph(twoEmails);
    m.repo.isSuppressed.mockResolvedValue(true);
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'stopped' });
  });
});
