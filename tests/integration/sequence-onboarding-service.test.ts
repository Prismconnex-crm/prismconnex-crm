/** Server-side evidence for the getting-started steps. All repositories and providers are mocked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  graphRepo: { get: vi.fn(), create: vi.fn(), saveConfig: vi.fn(), wakeEventWaiters: vi.fn() },
  onboardingRepo: {
    mark: vi.fn(), executedCount: vi.fn(), enrolledCount: vi.fn(), suppressedAmong: vi.fn(), activeElsewhere: vi.fn(), ownedGraph: vi.fn(),
    reviewCounts: vi.fn(), autoPaused: vi.fn(), stalled: vi.fn(), recentFailures: vi.fn(),
  },
  resolve: vi.fn(), senders: vi.fn(), sender: vi.fn(), enabled: vi.fn(), gmailSend: vi.fn(), audit: vi.fn(), heartbeat: vi.fn(), backlog: vi.fn(),
}));
vi.mock('@/repositories/sequence-graph.repository', () => ({ SequenceGraphRepository: m.graphRepo }));
vi.mock('@/repositories/sequence-onboarding.repository', () => ({ SequenceOnboardingRepository: m.onboardingRepo }));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: { resolveRecipients: m.resolve } }));
vi.mock('@/repositories/sequence-insights.repository', () => ({ SequenceInsightsRepository: { heartbeat: m.heartbeat, backlog: m.backlog } }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { senders: m.senders, sender: m.sender }, sequenceDispatcherEnabled: m.enabled }));
vi.mock('@/services/gmail-integration.service', () => ({ GmailIntegrationService: { sendRichMessage: m.gmailSend } }));
vi.mock('@/lib/audit/audit.service', () => ({ AuditService: { log: m.audit } }));
import { SequenceGraphService as S } from '@/services/sequence-graph.service';
import { SequenceOnboardingService as O } from '@/services/sequence-onboarding.service';
import { linearToGraph } from '@/lib/sequences/graph';
import { settingsFingerprint } from '@/lib/sequences/onboarding';
import { SequenceGraphSettingsSchema } from '@/models/sequence-graph';

const owner = { workspaceId: 'w1', userId: 'u1', email: 'me@x.test', role: 'SALES_REP' } as const;
const ready = [{ provider: 'gmail', email: 'me@x.test', ready: true, connected: true, readAccess: true, sendAccess: true, state: 'connected' }];
const base = { mode: 'graph', name: 'Seq', provider: 'gmail', eventName: '', timezone: 'Asia/Kolkata', startHour: 9, endHour: 17, weekdays: [1, 2, 3, 4, 5], dailyLimit: 50, minGapMinutes: 0, graph: linearToGraph([{ waitDays: 0, subject: 'Hello', body: 'Body' }]), settings: SequenceGraphSettingsSchema.parse({}) };
const seq = (over: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => ({ id: 's1', workspaceId: 'w1', name: 'Seq', status: 'draft', updatedAt: '', config: { ...base, ownerId: 'u1', revision: 3, recipients: [], ...config }, ...over });
const saved = () => m.graphRepo.saveConfig.mock.calls.at(-1)?.[2];

beforeEach(() => {
  vi.resetAllMocks();
  m.senders.mockResolvedValue(ready);
  m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'me@x.test' });
  m.enabled.mockReturnValue(true);
  m.onboardingRepo.mark.mockResolvedValue(true);
  m.graphRepo.create.mockResolvedValue('s9');
  m.audit.mockResolvedValue(undefined);
});

describe('step 5: confirming sending settings', () => {
  it('records the review with a fingerprint of the saved settings', async () => {
    m.graphRepo.get.mockResolvedValue(seq());
    await S.save(owner as never, 's1', { ...base, expectedRevision: 3, confirmSettings: true });
    const config = saved();
    expect(config.onboarding.settingsReviewed.fingerprint).toBe(settingsFingerprint(config));
    expect(config).not.toHaveProperty('confirmSettings');
  });

  it('refuses to confirm settings that would not work, and saves nothing', async () => {
    m.graphRepo.get.mockResolvedValue(seq());
    m.senders.mockResolvedValue([{ ...ready[0], ready: false, connected: false, state: 'expired' }]);
    await expect(S.save(owner as never, 's1', { ...base, expectedRevision: 3, confirmSettings: true })).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('authorization has expired') });
    expect(m.graphRepo.saveConfig).not.toHaveBeenCalled();
  });

  it('an ordinary save keeps earlier onboarding evidence; a duplicate starts fresh', async () => {
    const evidence = { testAccepted: { at: 'x', to: 'me@x.test' } };
    m.graphRepo.get.mockResolvedValue(seq({}, { onboarding: evidence }));
    await S.save(owner as never, 's1', { ...base, expectedRevision: 3 });
    expect(saved().onboarding).toEqual(evidence);
    await S.action(owner as never, 's1', { action: 'duplicate' });
    expect(m.graphRepo.create.mock.calls[0][1].onboarding).toBeUndefined();
  });
});

describe('step 6: test email', () => {
  it('is recorded only after the provider accepted it, and only to the signed-in address', async () => {
    m.graphRepo.get.mockResolvedValue(seq());
    vi.spyOn(S, 'preview').mockResolvedValue({ variants: { A: { subject: 'Hello', html: '<p>Body</p>', text: 'Body', missing: [] } } } as never);
    m.gmailSend.mockResolvedValue({ id: 'g1' });
    const result = await S.test(owner as never, 's1', { nodeId: 'email_1' });
    expect(m.gmailSend).toHaveBeenCalledWith(owner, expect.objectContaining({ to: 'me@x.test', subject: '[Test] Hello' }));
    expect(result).toMatchObject({ sentTo: 'me@x.test' });
    expect(m.onboardingRepo.mark).toHaveBeenCalledWith('w1', 's1', { testAccepted: { at: expect.any(String), to: 'me@x.test' } });

    m.onboardingRepo.mark.mockClear();
    m.gmailSend.mockRejectedValue(new Error('provider refused'));
    await expect(S.test(owner as never, 's1', { nodeId: 'email_1' })).rejects.toThrow('provider refused');
    expect(m.onboardingRepo.mark).not.toHaveBeenCalled();
  });
});

describe('step 8 and the tracked sequence', () => {
  it('activity review needs a step that really ran', async () => {
    m.graphRepo.get.mockResolvedValue(seq({ status: 'active' }));
    m.onboardingRepo.executedCount.mockResolvedValue(0);
    await expect(O.act(owner as never, { action: 'activity_reviewed', sequenceId: 's1' })).rejects.toMatchObject({ statusCode: 400 });
    expect(m.onboardingRepo.mark).not.toHaveBeenCalled();
    m.onboardingRepo.executedCount.mockResolvedValue(2);
    await O.act(owner as never, { action: 'activity_reviewed', sequenceId: 's1' });
    expect(m.onboardingRepo.mark).toHaveBeenCalledWith('w1', 's1', { activityReviewedAt: expect.any(String) });
  });

  it('only the owner can choose a tracked sequence, and not an archived one', async () => {
    m.graphRepo.get.mockResolvedValue(seq({ status: 'archived' }));
    await expect(O.act(owner as never, { action: 'select', sequenceId: 's1' })).rejects.toMatchObject({ statusCode: 400 });
    m.graphRepo.get.mockResolvedValue(seq());
    await expect(O.act({ ...owner, userId: 'u2' } as never, { action: 'select', sequenceId: 's1' })).rejects.toMatchObject({ statusCode: 403 });
    await O.act(owner as never, { action: 'select', sequenceId: 's1' });
    expect(m.onboardingRepo.mark).toHaveBeenCalledWith('w1', 's1', { selectedAt: expect.any(String) });
  });

  it('draft recipients count only people who would really be enrolled', async () => {
    m.resolve.mockResolvedValue([{ email: 'a@x.test' }, { email: 'b@x.test' }, { email: 'c@x.test' }]);
    m.onboardingRepo.suppressedAmong.mockResolvedValue(new Set(['b@x.test']));
    m.onboardingRepo.activeElsewhere.mockResolvedValue(new Set(['c@x.test']));
    const facts = await O.trackedFacts('w1', { ...seq({}, { recipients: [{ kind: 'lead', id: '1' }, { kind: 'lead', id: '2' }, { kind: 'lead', id: '3' }, { kind: 'lead', id: '4' }] }) } as never);
    expect(m.resolve).toHaveBeenCalledWith('w1', expect.any(Array), { dropUnavailable: true });
    expect(facts.recipients.eligible).toBe(1);
    expect(facts.recipients.rejected).toEqual([
      { reason: 'missing, without a valid email address, or listed twice', count: 1 },
      { reason: 'suppressed or unsubscribed', count: 1 },
      { reason: 'already in another active sequence', count: 1 },
    ]);
  });

  it('status() is read-only and reports the scheduler from the real heartbeat', async () => {
    m.onboardingRepo.ownedGraph.mockResolvedValue([]);
    for (const k of ['reviewCounts', 'autoPaused', 'stalled', 'recentFailures'] as const) m.onboardingRepo[k].mockResolvedValue([]);
    m.backlog.mockResolvedValue({ overdue: 0, oldestDueAt: null });
    m.heartbeat.mockResolvedValue({ name: 'sequence-dispatch', lastStartedAt: new Date(Date.now() - 20 * 60_000), lastFinishedAt: new Date(Date.now() - 20 * 60_000), lastSuccessAt: new Date(Date.now() - 20 * 60_000), lastError: null, lastProcessed: 0 });
    const result = await O.status(owner as never);
    expect(result.scheduler.status).toBe('delayed'); // a 20-minute-old success is stale, not "running"
    expect(result.onboarding.next?.id).toBe('create');
    expect(m.onboardingRepo.mark).not.toHaveBeenCalled();
  });
});
