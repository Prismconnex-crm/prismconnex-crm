import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  repo: {
    get: vi.fn(), create: vi.fn(), saveConfig: vi.fn(), setStatus: vi.fn(), publish: vi.fn(), versions: vi.fn(), version: vi.fn(),
    enroll: vi.fn(), recipient: vi.fn(), updateRecipient: vi.fn(), stepStatus: vi.fn(), markSkipped: vi.fn(), softDelete: vi.fn(),
    recipients: vi.fn(), activity: vi.fn(), history: vi.fn(), resume: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), wakeEventWaiters: vi.fn(),
  },
  audit: vi.fn(),
  resolve: vi.fn(), sender: vi.fn(), enabled: vi.fn(),
}));
vi.mock('@/repositories/sequence-graph.repository', () => ({ SequenceGraphRepository: m.repo }));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: { resolveRecipients: m.resolve } }));
vi.mock('@/lib/audit/audit.service', () => ({ AuditService: { log: m.audit } }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { sender: m.sender }, sequenceDispatcherEnabled: m.enabled }));
import { SequenceGraphService as S } from '@/services/sequence-graph.service';
import { BLANK_SEQUENCE_GRAPH, SEQUENCE_TEMPLATE_GRAPH } from '@/lib/sequences/graph';

const owner = { workspaceId: 'w1', userId: 'u1', email: 'o@x.test', role: 'SALES_REP' } as const;
const other = { ...owner, userId: 'u2' } as const;
const viewer = { ...owner, role: 'VIEWER' } as const;
const base = { mode: 'graph', name: 'Seq', provider: 'gmail', eventName: 'Expo', timezone: 'Asia/Kolkata', startHour: 9, endHour: 17, weekdays: [1, 2, 3, 4, 5], dailyLimit: 50 };
const settings = { stopOnReply: true, stopOnStatuses: ['CONVERTED', 'LOST'], reenroll: { mode: 'never' }, exclusive: true };
const seq = (over: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => ({
  id: 's1', workspaceId: 'w1', name: 'Seq', status: 'draft', updatedAt: '',
  config: { ...base, graph: SEQUENCE_TEMPLATE_GRAPH(), settings, ownerId: 'u1', revision: 3, recipients: [{ kind: 'lead', id: 'l1' }], ...config }, ...over,
});
const snap = { kind: 'lead', sourceId: 'l1', email: 'a@x.test', firstName: 'A', companyName: 'B' };

beforeEach(() => {
  vi.resetAllMocks();
  m.enabled.mockReturnValue(true);
  m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'o@x.test' });
  m.resolve.mockResolvedValue([snap]);
  m.repo.publish.mockResolvedValue({ version: 1, config: { ...seq().config, publishedVersion: 1 } });
  m.repo.enroll.mockResolvedValue({ added: 1, skipped: [] });
  m.repo.create.mockResolvedValue('s9');
  m.audit.mockResolvedValue(undefined);
});

describe('graph sequence lifecycle', () => {
  it('creates a draft owned by the caller at revision 1', async () => {
    m.repo.get.mockResolvedValue(seq());
    await S.create(owner as never, { ...base, graph: BLANK_SEQUENCE_GRAPH(), recipients: [] });
    expect(m.repo.create).toHaveBeenCalledWith(owner, expect.objectContaining({ ownerId: 'u1', revision: 1, mode: 'graph' }));
  });

  it('viewers cannot create and non-owners cannot change a sequence', async () => {
    await expect(S.create(viewer as never, { ...base, graph: BLANK_SEQUENCE_GRAPH() })).rejects.toMatchObject({ statusCode: 403 });
    m.repo.get.mockResolvedValue(seq());
    await expect(S.action(other as never, 's1', { action: 'pause' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('saving needs the current revision and keeps the live version and sender', async () => {
    m.repo.get.mockResolvedValue(seq({ status: 'active' }, { publishedVersion: 2, senderEmail: 'o@x.test', connectionId: 'c1' }));
    await expect(S.save(owner as never, 's1', { ...base, graph: BLANK_SEQUENCE_GRAPH() })).rejects.toMatchObject({ statusCode: 400 });
    await S.save(owner as never, 's1', { ...base, graph: BLANK_SEQUENCE_GRAPH(), expectedRevision: 3 });
    expect(m.repo.saveConfig).toHaveBeenCalledWith('w1', 's1', expect.objectContaining({ revision: 4, publishedVersion: 2, connectionId: 'c1' }), 3);
  });

  it('activating an invalid graph is refused with the problems listed', async () => {
    m.repo.get.mockResolvedValue(seq({}, { graph: BLANK_SEQUENCE_GRAPH() }));
    await expect(S.action(owner as never, 's1', { action: 'activate', expectedRevision: 3 })).rejects.toMatchObject({ statusCode: 422, details: { errors: expect.any(Array) } });
    expect(m.repo.publish).not.toHaveBeenCalled();
  });

  it('activating pins the sender, publishes v1 and enrolls the chosen recipients', async () => {
    m.repo.get.mockResolvedValue(seq());
    const out = await S.action(owner as never, 's1', { action: 'activate', expectedRevision: 3 });
    expect(m.repo.publish).toHaveBeenCalledWith('w1', 's1', 3, 'u1', expect.objectContaining({ senderEmail: 'o@x.test', connectionId: 'c1' }), 'active');
    expect(m.repo.enroll).toHaveBeenCalledWith('w1', 's1', [snap], 'start');
    expect(out).toMatchObject({ version: 1, added: 1 });
  });

  it('activation needs the dispatcher and a connected mailbox', async () => {
    m.repo.get.mockResolvedValue(seq());
    m.enabled.mockReturnValue(false);
    await expect(S.action(owner as never, 's1', { action: 'activate', expectedRevision: 3 })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('publishing changes creates the next version without touching status', async () => {
    m.repo.get.mockResolvedValue(seq({ status: 'active' }, { publishedVersion: 1 }));
    m.repo.publish.mockResolvedValue({ version: 2, config: {} });
    expect(await S.action(owner as never, 's1', { action: 'publish', expectedRevision: 3 })).toMatchObject({ version: 2 });
    expect(m.repo.publish).toHaveBeenCalledWith('w1', 's1', 3, 'u1');
  });

  it('pause, resume, duplicate and restore', async () => {
    m.repo.get.mockResolvedValue(seq({ status: 'active' }, { publishedVersion: 1, connectionId: 'c1', senderEmail: 'o@x.test' }));
    await S.action(owner as never, 's1', { action: 'pause' });
    expect(m.repo.setStatus).toHaveBeenCalledWith('w1', 's1', ['active'], 'paused');
    expect(m.audit).toHaveBeenCalledWith('w1', 'u1', 'Sequence', 's1', 'sequence.paused');
    await S.action(owner as never, 's1', { action: 'resume' });
    expect(m.repo.resume).toHaveBeenCalledWith('w1', 's1');
    // A resume is refused while the launch mailbox is gone or replaced.
    m.sender.mockResolvedValueOnce({ id: 'c2', accountEmail: 'new@x.test' });
    await expect(S.action(owner as never, 's1', { action: 'resume' })).rejects.toMatchObject({ statusCode: 400 });
    expect(m.repo.resume).toHaveBeenCalledOnce();
    await S.action(owner as never, 's1', { action: 'duplicate' });
    expect(m.repo.create).toHaveBeenCalledWith(owner, expect.objectContaining({ name: 'Seq (copy)', revision: 1, publishedVersion: undefined, connectionId: undefined, pauseReason: undefined, archivedFrom: undefined }));
    m.repo.version.mockResolvedValue({ graph: BLANK_SEQUENCE_GRAPH(), settings });
    await S.action(owner as never, 's1', { action: 'restore', version: 1, expectedRevision: 3 });
    expect(m.repo.saveConfig).toHaveBeenLastCalledWith('w1', 's1', expect.objectContaining({ graph: BLANK_SEQUENCE_GRAPH(), revision: 4 }), 3);
  });

  it('archive and unarchive go through the repository and are audited', async () => {
    m.repo.get.mockResolvedValue(seq({ status: 'paused' }, { publishedVersion: 1 }));
    await S.action(owner as never, 's1', { action: 'archive' });
    expect(m.repo.archive).toHaveBeenCalledWith('w1', 's1');
    m.repo.get.mockResolvedValue(seq({ status: 'archived' }, { publishedVersion: 1, archivedFrom: 'paused' }));
    await S.action(owner as never, 's1', { action: 'unarchive' });
    expect(m.repo.unarchive).toHaveBeenCalledWith('w1', 's1');
    expect(m.audit).toHaveBeenCalledWith('w1', 'u1', 'Sequence', 's1', 'sequence.archived');
    await expect(S.action(other as never, 's1', { action: 'archive' })).rejects.toBeTruthy();
  });

  it('enrolls only into an active sequence, at the live version start node', async () => {
    m.repo.get.mockResolvedValue(seq());
    await expect(S.enroll(owner as never, 's1', { recipients: [{ kind: 'lead', id: 'l1' }] })).rejects.toMatchObject({ statusCode: 409 });
    m.repo.get.mockResolvedValue(seq({ status: 'active' }, { publishedVersion: 2 }));
    m.repo.version.mockResolvedValue({ graph: SEQUENCE_TEMPLATE_GRAPH(), settings });
    await S.enroll(owner as never, 's1', { recipients: [{ kind: 'lead', id: 'l1' }] });
    expect(m.repo.version).toHaveBeenCalledWith('w1', 's1', 2);
    expect(m.repo.enroll).toHaveBeenCalledWith('w1', 's1', [snap], 'start');
  });

  it('recipient actions: retry a failed step, skip an uncertain one, never retry an uncertain send', async () => {
    m.repo.get.mockResolvedValue(seq({ status: 'active' }, { publishedVersion: 1 }));
    m.repo.recipient.mockResolvedValue({ id: 'r1', status: 'review', cursor: 'email_1', version: 1, enrollment: 1 });
    m.repo.version.mockResolvedValue({ graph: SEQUENCE_TEMPLATE_GRAPH(), settings });
    m.repo.stepStatus.mockResolvedValue('uncertain');
    await expect(S.recipientAction(owner as never, 's1', { action: 'retry', recipientId: 'r1' })).rejects.toMatchObject({ statusCode: 400 });
    await S.recipientAction(owner as never, 's1', { action: 'skip', recipientId: 'r1' });
    expect(m.repo.markSkipped).toHaveBeenCalledWith({ id: 'r1', workspaceId: 'w1', enrollment: 1 }, { id: 'email_1', type: 'send_email' }, expect.any(String));
    expect(m.repo.updateRecipient).toHaveBeenLastCalledWith('w1', 'r1', ['review'], expect.objectContaining({ status: 'active', cursor: 'email_1' }));
    m.repo.stepStatus.mockResolvedValue('failed');
    await S.recipientAction(owner as never, 's1', { action: 'retry', recipientId: 'r1' });
    expect(m.repo.updateRecipient).toHaveBeenLastCalledWith('w1', 'r1', ['review'], expect.objectContaining({ status: 'active', cursor: 'email_1' }));
    await S.recipientAction(owner as never, 's1', { action: 'stop', recipientId: 'r1' });
    expect(m.repo.updateRecipient).toHaveBeenLastCalledWith('w1', 'r1', ['active', 'processing', 'review', 'paused'], expect.objectContaining({ status: 'stopped' }));
  });
});

describe('event date changes on a live sequence', () => {
  const event = (date: string) => ({ slug: 'expo', name: 'Expo', date });
  it('wakes event waiters when the date moves or is set for the first time, not otherwise', async () => {
    const run = async (before: string | null, after: string) => {
      m.repo.wakeEventWaiters.mockClear();
      m.repo.get.mockResolvedValue(seq({ status: 'active' }, { publishedVersion: 1, ...(before ? { event: event(before) } : {}) }));
      await S.save(owner as never, 's1', { ...base, graph: SEQUENCE_TEMPLATE_GRAPH(), settings, expectedRevision: 3, event: event(after) });
      return m.repo.wakeEventWaiters.mock.calls.length;
    };
    expect(await run('2027-03-01', '2027-03-08')).toBe(1);
    expect(await run(null, '2027-03-08')).toBe(1);
    expect(await run('2027-03-08', '2027-03-08')).toBe(0);
  });
});
