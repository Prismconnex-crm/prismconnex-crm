import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  repo: {
    claim: vi.fn(), version: vi.fn(), completedNodes: vi.fn(), claimStep: vi.fn(), attempts: vi.fn(), logSteps: vi.fn(),
    finish: vi.fn(), sentToday: vi.fn(), isSuppressed: vi.fn(), createTask: vi.fn(), task: vi.fn(),
    lastSendAt: vi.fn(), meetingSince: vi.fn(), suppress: vi.fn(), pauseForSystem: vi.fn(),
    claimReplyWatch: vi.fn(), markRepliedAfterCompletion: vi.fn(),
  },
  ownerTenant: vi.fn(), currentLead: vi.fn(), sender: vi.fn(), send: vi.fn(), reply: vi.fn(), notify: vi.fn(),
  member: vi.fn(), bounced: vi.fn(), outlookBounced: vi.fn(), emit: vi.fn(),
}));
vi.mock('@/repositories/sequence-graph.repository', () => ({ SequenceGraphRepository: m.repo }));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: { ownerTenant: m.ownerTenant } }));
vi.mock('@/repositories/automation.repository', () => ({ AutomationRepository: { currentLead: m.currentLead } }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { sender: m.sender } }));
// `send` receives (tenant, message); the old positional shape is kept by the adapter below.
vi.mock('@/services/gmail-integration.service', () => ({ GmailIntegrationService: { incomingSince: m.reply, bouncedSince: m.bounced, sendRichMessage: (t: unknown, msg: { to: string; subject: string; text: string }) => m.send(t, 'gmail', msg.to, { subject: msg.subject, body: msg.text, raw: msg }) } }));
vi.mock('@/services/outlook-integration.service', () => ({ OutlookIntegrationService: { incomingSince: m.reply, bouncedSince: m.outlookBounced, sendRichMessage: (t: unknown, p: string, msg: { to: string; subject: string; html: string }) => m.send(t, p, msg.to, { subject: msg.subject, body: msg.html, raw: msg }) } }));
vi.mock('@/services/sequence-events', () => ({ emitSequenceEvent: m.emit }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { createSystem: m.notify } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { membership: { findFirst: m.member } } }));
import { SequenceGraphRunner } from '@/services/sequence-graph-runner';
import { SEQUENCE_TEMPLATE_GRAPH, linearToGraph } from '@/lib/sequences/graph';
import type { SequenceGraph } from '@/models/sequence-graph';
import { engineLead } from './automation-fixtures';
import { eventPlanGraph } from '@/lib/sequences/templates';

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
const HUMAN = { subject: 'Re: Hi Ana', headers: {} };
const OOO = { subject: 'Automatic reply: Out of office', headers: { 'auto-submitted': 'auto-replied' } };
const useGraph = (graph: SequenceGraph, s = settings) => m.repo.version.mockResolvedValue({ graph, settings: s });
const finished = () => m.repo.finish.mock.calls.at(-1)?.[1];

beforeEach(() => {
  vi.resetAllMocks();
  m.ownerTenant.mockResolvedValue({ workspaceId: 'w1', userId: 'u1', email: 'owner@x.test', role: 'SALES_REP' });
  m.currentLead.mockResolvedValue(engineLead({ id: 'l1', fullName: 'Ana Silva', email: 'ana@x.test', status: 'CONTACTED' }));
  m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'owner@x.test' });
  m.send.mockResolvedValue({ id: 'msg' });
  m.reply.mockResolvedValue([]);
  m.bounced.mockResolvedValue(false);
  m.outlookBounced.mockResolvedValue(false);
  m.repo.meetingSince.mockResolvedValue(false);
  m.repo.lastSendAt.mockResolvedValue(null);
  m.repo.pauseForSystem.mockResolvedValue(true);
  m.notify.mockResolvedValue({ id: 'n1' });
  m.emit.mockResolvedValue(undefined);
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
    m.reply.mockResolvedValue([HUMAN]);
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'replied', cursor: null });
    expect(m.notify).toHaveBeenCalledWith('w1', 'u1', expect.objectContaining({ eventKey: 'sequence-response:r1:1' }));
  });

  it('with stop-on-reply off, the workflow branches on replied instead', async () => {
    useGraph(SEQUENCE_TEMPLATE_GRAPH(), { ...settings, stopOnReply: false });
    m.reply.mockResolvedValue([HUMAN]);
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

  it('a changed or disconnected mailbox pauses the sequence; a missing step goes to review', async () => {
    useGraph(twoEmails);
    m.sender.mockResolvedValue({ id: 'other', accountEmail: 'new@x.test' });
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(m.repo.pauseForSystem).toHaveBeenCalledWith('w1', 's1', expect.stringContaining('mailbox changed'));
    expect(finished()).toMatchObject({ status: 'active', cursor: 'start', nextAt: new Date(now.getTime() + 15 * 60_000) });
    m.sender.mockRejectedValue(new Error('not connected'));
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.repo.pauseForSystem).toHaveBeenLastCalledWith('w1', 's1', expect.stringContaining('disconnected'));
    expect(m.send).not.toHaveBeenCalled();
    m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'owner@x.test' });
    await SequenceGraphRunner.run(claim({}, 'ghost') as never, now);
    expect(finished()).toMatchObject({ status: 'review', note: expect.stringContaining('no longer exists') });
  });

  it('a provider auth failure at send time pauses the sequence and retries later (nothing was sent)', async () => {
    useGraph(twoEmails);
    m.send.mockRejectedValue(Object.assign(new Error('401'), { code: 'token_expired' }));
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.repo.pauseForSystem).toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'active', cursor: 'email_1' });
    expect(finished().status).not.toBe('review');
  });

  it('an out-of-office reply stops by default but is ignored when autoReplies is continue', async () => {
    useGraph(twoEmails);
    m.reply.mockResolvedValue([OOO]);
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'replied' });
    useGraph(twoEmails, { ...settings, autoReplies: 'continue' } as never);
    m.repo.completedNodes.mockResolvedValue(new Set(['email_1']));
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.send).toHaveBeenCalledOnce();
  });

  it('a booked meeting stops before the next outreach step', async () => {
    useGraph(twoEmails);
    m.repo.meetingSince.mockResolvedValue(true);
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'stopped', context: expect.objectContaining({ outcome: 'meeting_booked' }) });
  });

  it('a Gmail hard bounce suppresses the address and stops; an Outlook NDR does the same', async () => {
    useGraph(twoEmails);
    m.repo.completedNodes.mockResolvedValue(new Set(['email_1']));
    m.bounced.mockResolvedValue(true);
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(m.repo.suppress).toHaveBeenCalledWith('w1', 'ana@x.test', expect.stringContaining('bounce'));
    expect(finished()).toMatchObject({ status: 'stopped' });

    // Outlook: no non-delivery report → the follow-up goes out; Gmail is never asked.
    vi.mocked(m.repo.suppress).mockClear();
    m.bounced.mockClear();
    m.repo.version.mockResolvedValue({ graph: twoEmails, settings });
    const outlook = () => { const c = claim({}, 'email_2'); (c.sequence as { config: Record<string, unknown> }).config = { ...config, provider: 'outlook' }; return c; };
    await SequenceGraphRunner.run(outlook() as never, now);
    expect(m.outlookBounced).toHaveBeenCalledWith(expect.anything(), 'outlook', 'ana@x.test', expect.any(Date));
    expect(m.bounced).not.toHaveBeenCalled();
    expect(m.repo.suppress).not.toHaveBeenCalled();
    expect(m.send).toHaveBeenCalledOnce();

    // Outlook: an NDR is found → stopped and suppressed, nothing sent.
    m.send.mockClear();
    m.outlookBounced.mockResolvedValue(true);
    await SequenceGraphRunner.run(outlook() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(m.repo.suppress).toHaveBeenCalledWith('w1', 'ana@x.test', expect.stringContaining('bounce'));
    expect(finished()).toMatchObject({ status: 'stopped' });
  });

  it('a failed Outlook bounce check sends nothing and retries', async () => {
    useGraph(twoEmails);
    m.repo.completedNodes.mockResolvedValue(new Set(['email_1']));
    const c = claim({}, 'email_2'); (c.sequence as { config: Record<string, unknown> }).config = { ...config, provider: 'outlook' };
    m.outlookBounced.mockRejectedValue(new Error('graph down'));
    await SequenceGraphRunner.run(c as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'active', cursor: 'email_2' });
  });

  it('A/B variants are assigned deterministically per recipient', async () => {
    const graph = linearToGraph([{ waitDays: 0, subject: 'A {{FirstName}}', body: 'a' }]);
    (graph.nodes.find((n) => n.type === 'send_email')!.config as Record<string, unknown>).variantB = { subject: 'B {{FirstName}}', body: 'b' };
    useGraph(graph);
    const subjects = new Set<string>();
    for (const id of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8']) {
      m.send.mockClear();
      await SequenceGraphRunner.run(claim({ id }) as never, now);
      subjects.add(m.send.mock.calls[0][3].subject);
      await SequenceGraphRunner.run(claim({ id }) as never, now);
      expect(m.send.mock.calls[1][3].subject).toBe(m.send.mock.calls[0][3].subject);
    }
    expect(subjects).toEqual(new Set(['A Ana', 'B Ana']));
  });

  it('the minimum gap between emails defers the send', async () => {
    useGraph(twoEmails);
    const gapped = claim();
    (gapped.sequence as { config: Record<string, unknown> }).config = { ...config, minGapMinutes: 10 };
    m.repo.lastSendAt.mockResolvedValue(new Date(now.getTime() - 4 * 60_000));
    await SequenceGraphRunner.run(gapped as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'active', cursor: 'email_1', nextAt: new Date(now.getTime() + 6 * 60_000) });
  });

  it('a reply on a lead recipient emits sequence.replied for automations', async () => {
    useGraph(twoEmails);
    m.reply.mockResolvedValue([HUMAN]);
    await SequenceGraphRunner.run(claim({}, 'email_2') as never, now);
    expect(m.emit).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'sequence.replied', sequenceId: 's1', recipientId: 'r1', enrollment: 1 }));
  });

  it('event-relative waits follow a moved event date, and are remembered while waiting', async () => {
    const graph = eventPlanGraph([{ offsetDays: -7, channel: 'email', subject: 'S {{FirstName}}', body: 'B' }]);
    const delay = graph.nodes.find((n) => n.type === 'delay')!;
    const email = graph.nodes.find((n) => n.type === 'send_email')!;
    useGraph(graph);
    const withEvent = (date: string, over: Record<string, unknown> = {}, at?: string) => {
      const c = claim(over, at);
      (c.sequence as { config: Record<string, unknown> }).config = { ...config, event: { slug: 'x', name: 'Expo', date } };
      return c;
    };
    // Event on 2026-12-30: -7 days at 09:00 IST is 2026-12-23T03:30Z, so the run waits and remembers the step.
    await SequenceGraphRunner.run(withEvent('2026-12-30') as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'active', nextAt: new Date('2026-12-23T03:30:00.000Z'), context: expect.objectContaining({ eventWait: delay.id }) });

    // The event moved a week later: on wake the recipient re-waits instead of emailing early.
    await SequenceGraphRunner.run(withEvent('2027-01-06', { context: { eventWait: delay.id } }, email.id) as never, new Date('2026-12-23T03:31:00.000Z'));
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'active', cursor: email.id, nextAt: new Date('2026-12-30T03:30:00.000Z') });

    // When the (new) day arrives the email goes out and the marker is cleared.
    await SequenceGraphRunner.run(withEvent('2027-01-06', { context: { eventWait: delay.id } }, email.id) as never, new Date('2026-12-30T03:31:00.000Z'));
    expect(m.send).toHaveBeenCalledOnce();
    expect(finished().context?.eventWait).toBeUndefined();
  });

  it('a suppressed address stops the run', async () => {
    useGraph(twoEmails);
    m.repo.isSuppressed.mockResolvedValue(true);
    await SequenceGraphRunner.run(claim() as never, now);
    expect(m.send).not.toHaveBeenCalled();
    expect(finished()).toMatchObject({ status: 'stopped' });
  });
});

describe('reply watch after the sequence finished', () => {
  const done = () => claim({ status: 'completed', cursor: null, context: { outcome: 'completed', sent: '2' } }, 'start');
  beforeEach(() => {
    m.repo.version.mockResolvedValue({ graph: twoEmails, settings: { ...settings, notifyOnReply: true } });
    m.repo.markRepliedAfterCompletion.mockResolvedValue(true);
  });

  it('returns false when nobody is due', async () => {
    m.repo.claimReplyWatch.mockResolvedValue(null);
    await expect(SequenceGraphRunner.watchOne()).resolves.toBe(false);
  });

  it('records a late human reply, notifies the owner and emits sequence.replied, never sending', async () => {
    m.repo.claimReplyWatch.mockResolvedValue(done());
    m.reply.mockResolvedValue([HUMAN]);
    await expect(SequenceGraphRunner.watchOne()).resolves.toBe(true);
    expect(m.repo.markRepliedAfterCompletion).toHaveBeenCalledWith({ id: 'r1', workspaceId: 'w1', enrollment: 1 }, expect.stringContaining('after the sequence finished'), expect.objectContaining({ outcome: 'replied', replied: 'true' }));
    expect(m.emit).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'sequence.replied', recipientId: 'r1' }));
    expect(m.notify).toHaveBeenCalledOnce();
    expect(m.send).not.toHaveBeenCalled();
  });

  it('an out-of-office after the end is not a reply', async () => {
    m.repo.claimReplyWatch.mockResolvedValue(done());
    m.reply.mockResolvedValue([OOO]);
    await SequenceGraphRunner.watchOne();
    expect(m.repo.markRepliedAfterCompletion).not.toHaveBeenCalled();
    expect(m.emit).not.toHaveBeenCalled();
  });

  it('a reply already recorded by another worker emits nothing twice', async () => {
    m.repo.claimReplyWatch.mockResolvedValue(done());
    m.reply.mockResolvedValue([HUMAN]);
    m.repo.markRepliedAfterCompletion.mockResolvedValue(false);
    await SequenceGraphRunner.watchOne();
    expect(m.emit).not.toHaveBeenCalled();
    expect(m.notify).not.toHaveBeenCalled();
  });

  it('a disconnected mailbox or a mailbox error is skipped quietly', async () => {
    m.repo.claimReplyWatch.mockResolvedValue(done());
    m.sender.mockResolvedValue({ id: 'other', accountEmail: 'new@x.test' });
    await expect(SequenceGraphRunner.watchOne()).resolves.toBe(true);
    expect(m.reply).not.toHaveBeenCalled();
    m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'owner@x.test' });
    m.reply.mockRejectedValue(new Error('gmail down'));
    await expect(SequenceGraphRunner.watchOne()).resolves.toBe(true);
    expect(m.repo.markRepliedAfterCompletion).not.toHaveBeenCalled();
  });
});
