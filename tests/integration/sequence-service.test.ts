import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  detail: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  resolveRecipients: vi.fn(),
  launch: vi.fn(),
  transition: vi.fn(),
  senders: vi.fn(),
  find: vi.fn(),
  send: vi.fn(),
}));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: mocks }));
vi.mock('@/repositories/integration-connection.repository', () => ({
  IntegrationConnectionRepository: { find: mocks.find },
}));
vi.mock('@/services/gmail-integration.service', () => ({
  GmailIntegrationService: { sendMessage: mocks.send },
}));
vi.mock('@/services/outlook-integration.service', () => ({
  OutlookIntegrationService: { sendMessage: mocks.send },
}));
import { SequenceService } from '@/services/sequence.service';
const tenant = { workspaceId: 'w1', userId: 'u1', email: 'owner@example.com', role: 'SALES_REP' };
const config = {
  ownerId: 'u1',
  name: 'Followup',
  provider: 'gmail',
  eventName: '',
  timezone: 'UTC',
  startHour: 9,
  endHour: 17,
  weekdays: [1, 2, 3, 4, 5],
  dailyLimit: 20,
  steps: [{ waitDays: 0, subject: 'Hi {{firstName}}', body: 'Hello' }],
  recipients: [{ kind: 'lead', id: 'l1' }],
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ id: 's1', workspaceId: 'w1', status: 'draft', config });
  mocks.find.mockResolvedValue({
    id: 'c1',
    status: 'connected',
    accountEmail: 'owner@example.com',
    scopes:
      'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send',
  });
  mocks.resolveRecipients.mockResolvedValue([
    { email: 'ana@example.com', firstName: 'Ana', companyName: '', kind: 'lead', sourceId: 'l1' },
  ]);
});
describe('sequence service boundaries', () => {
  it('deletes only a sequence owned by a sales-capable member', async () => {
    await expect(SequenceService.remove({...tenant,role:'VIEWER'},'s1')).rejects.toThrow();
    await expect(SequenceService.remove({...tenant,userId:'another'},'s1')).rejects.toThrow();
    expect(mocks.remove).not.toHaveBeenCalled();
    await SequenceService.remove(tenant,'s1');
    expect(mocks.remove).toHaveBeenCalledWith(tenant,'s1');
  });
  it('permits recovery from a transient Gmail error, but not revoked access', async () => {
    const connection = await mocks.find();
    mocks.find.mockResolvedValue({ ...connection, status: 'error', lastError: 'rate_limited' });
    expect((await SequenceService.sender(tenant, 'gmail')).id).toBe('c1');
    mocks.find.mockResolvedValue({ ...connection, status: 'error', lastError: 'token_expired' });
    await expect(SequenceService.sender(tenant, 'gmail')).rejects.toThrow();
  });
  it('previews launched snapshots even if the CRM contact was deleted', async () => {
    mocks.detail.mockResolvedValue({
      recipients: [
        { data: { email: 'old@example.com', firstName: 'Original', companyName: 'Original Co' } },
      ],
    });
    const result = await SequenceService.preview(tenant, {
      id: 's1',
      status: 'paused',
      config,
    } as never);
    expect(result[0].steps[0].subject).toBe('Hi Original');
    expect(mocks.resolveRecipients).not.toHaveBeenCalled();
  });
  it('denies viewers and other owners before saving', async () => {
    await expect(
      SequenceService.save({ ...tenant, role: 'VIEWER' }, config, 's1')
    ).rejects.toThrow();
    await expect(SequenceService.save({ ...tenant, userId: 'u2' }, config, 's1')).rejects.toThrow();
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('makes launched content immutable even when paused', async () => {
    mocks.get.mockResolvedValue({ id: 's1', status: 'paused', config });
    await expect(SequenceService.save(tenant, config, 's1')).rejects.toThrow(/draft/i);
  });
  it('resolves recipient IDs inside the current workspace', async () => {
    await SequenceService.save(tenant, config, 's1');
    expect(mocks.resolveRecipients).toHaveBeenCalledWith('w1', config.recipients);
    expect(mocks.save).toHaveBeenCalledWith(
      tenant,
      expect.objectContaining({ ownerId: 'u1' }),
      's1'
    );
  });
  it('blocks launch if a variable cannot be filled', async () => {
    mocks.get.mockResolvedValue({
      id: 's1',
      status: 'draft',
      config: { ...config, steps: [{ waitDays: 0, subject: 'Hi', body: '{{companyName}}' }] },
    });
    vi.stubEnv('SEQUENCES_ENABLED', 'true');
    vi.stubEnv('CRON_SECRET', 'test-only');
    await expect(SequenceService.action(tenant, 's1', 'launch')).rejects.toThrow(/companyName/);
    expect(mocks.launch).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
  it('duplicates even when an original recipient was deleted', async () => {
    mocks.get.mockResolvedValue({
      id: 's1',
      name: 'Followup',
      status: 'active',
      config: { ...config, recipients: [{ kind: 'lead', id: 'l1' }, { kind: 'lead', id: 'gone' }] },
    });
    await SequenceService.action(tenant, 's1', 'duplicate');
    expect(mocks.resolveRecipients).toHaveBeenCalledWith(
      'w1',
      [{ kind: 'lead', id: 'l1' }, { kind: 'lead', id: 'gone' }],
      { dropUnavailable: true }
    );
    expect(mocks.save).toHaveBeenCalledWith(
      tenant,
      expect.objectContaining({ recipients: [{ kind: 'lead', id: 'l1' }] }),
      undefined
    );
  });
  it('sends the test for the recipient chosen in the preview', async () => {
    mocks.resolveRecipients.mockResolvedValue([
      { email: 'ana@example.com', firstName: 'Ana', companyName: '', kind: 'lead', sourceId: 'l1' },
      { email: 'bo@example.com', firstName: 'Bo', companyName: '', kind: 'lead', sourceId: 'l2' },
    ]);
    await SequenceService.action(tenant, 's1', 'test', undefined, { previewIndex: 1 });
    expect(mocks.send).toHaveBeenCalledWith(
      tenant,
      expect.objectContaining({ subject: '[Test] Hi Bo' })
    );
  });
  it("sends tests only to the current user's own email", async () => {
    await SequenceService.action(tenant, 's1', 'test');
    expect(mocks.send).toHaveBeenCalledWith(
      tenant,
      expect.objectContaining({ to: [tenant.email] })
    );
  });
});
