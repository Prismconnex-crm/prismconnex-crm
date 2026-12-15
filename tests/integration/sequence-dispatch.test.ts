import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  ownerTenant: vi.fn(),
  markSending: vi.fn(),
  finish: vi.fn(),
  sender: vi.fn(),
  send: vi.fn(),
  reply: vi.fn(),
  graph: vi.fn(),
  watch: vi.fn(),
}));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: mocks }));
// Scheduler heartbeat writes go to the database; never from tests.
vi.mock('@/repositories/sequence-insights.repository', () => ({ SequenceInsightsRepository: { beat: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('@/services/sequence.service', () => ({
  SequenceService: mocks,
  sequenceDispatcherEnabled: () => true,
}));
vi.mock('@/services/gmail-integration.service', () => ({
  GmailIntegrationService: { hasIncomingSince: mocks.reply },
}));
vi.mock('@/services/outlook-integration.service', () => ({
  OutlookIntegrationService: { hasIncomingSince: mocks.reply },
}));
vi.mock('@/services/notification.service', () => ({
  NotificationService: { createSystem: vi.fn().mockResolvedValue(null) },
}));
vi.mock('@/services/sequence-graph-runner', () => ({ SequenceGraphRunner: { dispatchOne: mocks.graph, watchOne: mocks.watch } }));
import { SequenceDispatchService } from '@/services/sequence-dispatch.service';
const claim = {
  sequence: {
    id: 's',
    workspaceId: 'w',
    config: {
      ownerId: 'u',
      provider: 'gmail',
      senderEmail: 'owner@example.com',
      connectionId: 'c',
      eventName: 'Expo',
      steps: [{ subject: 'Hello', body: 'Hi {{firstName}}', waitDays: 0 }],
    },
  },
  recipient: {
    id: 'r',
    stepIndex: 0,
    startedAt: '2026-12-01T00:00:00Z',
    data: { email: 'ana@example.com', firstName: 'Ana', companyName: '' },
  },
  attemptId: 'a',
  tries: 1,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.graph.mockReset();
  mocks.graph.mockResolvedValue(false);
  mocks.watch.mockReset();
  mocks.watch.mockResolvedValue(false);
  mocks.claim.mockResolvedValueOnce(claim).mockResolvedValue(null);
  mocks.ownerTenant.mockResolvedValue({
    workspaceId: 'w',
    userId: 'u',
    email: 'owner@example.com',
    role: 'SALES_REP',
  });
  mocks.sender.mockResolvedValue({ id: 'c', accountEmail: 'owner@example.com' });
  mocks.reply.mockResolvedValue(false);
  mocks.markSending.mockResolvedValue(true);
});
describe('durable sequence dispatch', () => {
  it('after due work, checks finished recipients for late replies, at most 25 per tick', async () => {
    mocks.claim.mockReset();
    mocks.claim.mockResolvedValue(null);
    mocks.watch.mockResolvedValue(true);
    const result = await SequenceDispatchService.dispatch();
    expect(result).toMatchObject({ processed: 0, watched: 25 });
    mocks.watch.mockReset();
    mocks.watch.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('db')).mockResolvedValue(true);
    await expect(SequenceDispatchService.dispatch()).resolves.toMatchObject({ watched: 1 });
  });
  it('drains several due recipients in one invocation', async () => {
    mocks.claim.mockReset();
    mocks.claim
      .mockResolvedValueOnce(claim)
      .mockResolvedValueOnce({ ...claim, attemptId: 'b' })
      .mockResolvedValue(null);
    const result = await SequenceDispatchService.dispatch();
    expect(result).toEqual({ processed: 2, watched: 0, enabled: true });
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });
  it('stops claiming once the time budget is spent', async () => {
    mocks.claim.mockReset();
    mocks.claim.mockResolvedValue(claim);
    const result = await SequenceDispatchService.dispatch({ budgetMs: 0 });
    expect(result).toEqual({ processed: 1, watched: 0, enabled: true });
    expect(mocks.watch).not.toHaveBeenCalled();
  });
  it('stops on incoming mail without sending', async () => {
    mocks.reply.mockResolvedValue(true);
    await SequenceDispatchService.dispatch();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledWith(claim, 'replied', expect.any(String));
  });
  it('defers when reply lookup fails', async () => {
    mocks.reply.mockRejectedValue(new Error('offline'));
    await SequenceDispatchService.dispatch();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledWith(claim, 'retry', expect.any(String));
  });
  it('records uncertain send failures for review instead of retrying', async () => {
    mocks.send.mockRejectedValue(new Error('timeout'));
    await SequenceDispatchService.dispatch();
    expect(mocks.finish).toHaveBeenCalledWith(claim, 'review', expect.any(String));
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
  it('checks pause and suppression again immediately before sending', async () => {
    mocks.markSending.mockResolvedValue(false);
    await SequenceDispatchService.dispatch();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('rejects a mailbox changed after launch', async () => {
    mocks.sender.mockResolvedValue({ id: 'c', accountEmail: 'different@example.com' });
    await SequenceDispatchService.dispatch();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledWith(claim, 'review', expect.any(String));
  });
  it('rechecks owner membership and permissions', async () => {
    mocks.ownerTenant.mockResolvedValue(null);
    await SequenceDispatchService.dispatch();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('records provider acceptance after a successful send', async () => {
    mocks.send.mockResolvedValue({ id: 'mail' });
    await SequenceDispatchService.dispatch();
    expect(mocks.finish).toHaveBeenCalledWith(claim, 'accepted', expect.any(String));
  });

  it('drains graph recipients alongside linear ones', async () => {
    mocks.claim.mockReset();
    mocks.claim.mockResolvedValue(null);
    mocks.graph.mockReset();
    mocks.graph.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    const out = await SequenceDispatchService.dispatch();
    expect(out.processed).toBe(2);
    expect(mocks.graph).toHaveBeenCalledTimes(3);
  });

  it('a failing graph claim (e.g. migration not applied) never stops linear sending', async () => {
    mocks.graph.mockReset();
    mocks.graph.mockRejectedValue(new Error('column "version" does not exist'));
    await expect(SequenceDispatchService.dispatch()).resolves.toMatchObject({ enabled: true });
    expect(mocks.claim).toHaveBeenCalled();
  });
});
