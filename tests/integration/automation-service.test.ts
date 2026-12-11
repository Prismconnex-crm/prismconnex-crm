import { beforeEach, describe, expect, it, vi } from 'vitest';
const repo = vi.hoisted(() => ({ list: vi.fn(), history: vi.fn(), stats: vi.fn(), save: vi.fn(), remove: vi.fn(), byTrigger: vi.fn(), enqueue: vi.fn(), get: vi.fn(), currentLead: vi.fn(), finish: vi.fn(), dueCandidates: vi.fn(), claim: vi.fn() }));
const notifications = vi.hoisted(() => ({ recipient: vi.fn(), createIfAbsent: vi.fn(), createAutomationNotification: vi.fn(), preferenceFor: vi.fn(() => 'notifyNewLead') }));
vi.mock('@/repositories/automation.repository', () => ({ AutomationRepository: repo }));
vi.mock('@/repositories/notification.repository', () => ({ NotificationRepository: notifications }));
vi.mock('@/lib/notifications/realtime', () => ({ broadcastNotification: vi.fn() }));
import { AutomationService } from '@/services/automation.service';
const tenant = { userId: 'u1', workspaceId: 'w1', role: 'ADMIN', email: 'sample@example.test' };
const lead = { id: 'l1', workspaceId: 'w1', fullName: 'Sample lead', ownerId: 'u1', source: 'MANUAL', status: 'NEW', updatedAt: '2026-12-08T10:00:00Z', nextFollowUpAt: null };
const rule = { id: 'r1', workspaceId: 'w1', name: 'Lead alert', trigger: 'lead.created', status: 'active', conditions: {}, revision: 1 };
const run = { id: 'run1', workspaceId: 'w1', ruleId: 'r1', ruleRevision: 1, eventKey: 'event1', leadId: 'l1', lead, attempts: 1 };
beforeEach(() => {
  vi.resetAllMocks();
  repo.byTrigger.mockResolvedValue(rule); repo.get.mockResolvedValue(rule); repo.currentLead.mockResolvedValue(lead);
  repo.enqueue.mockResolvedValue('run1'); repo.finish.mockResolvedValue(undefined);
  notifications.recipient.mockResolvedValue({ supabaseUserId: null, preferences: { notifyNewLead: true } });
  notifications.preferenceFor.mockReturnValue('notifyNewLead'); notifications.createIfAbsent.mockResolvedValue({ id: 'n1' });
  notifications.createAutomationNotification.mockResolvedValue({ status: 'created', notification: { id: 'n1' }, supabaseUserId: null });
});
describe('automation service', () => {
  it('requires admin for writes and scopes saves to the tenant', async () => {
    await expect(AutomationService.save({ ...tenant, role: 'SALES_REP' }, rule)).rejects.toMatchObject({ statusCode: 403 });
    expect(repo.save).not.toHaveBeenCalled();
    const input = { name: 'Lead alert', trigger: 'lead.created', status: 'active', conditions: {} } as const;
    await AutomationService.save(tenant, input);
    expect(repo.save).toHaveBeenCalledWith('w1', input, undefined);
  });
  it('preserves existing alerts when schema is absent or rule is draft', async () => {
    repo.byTrigger.mockRejectedValueOnce({ code: 'P2010', meta: { code: '42P01' } });
    expect(await AutomationService.handleLeadEvent('lead.created', lead)).toBe(false);
    repo.byTrigger.mockResolvedValueOnce({ ...rule, status: 'draft' });
    expect(await AutomationService.handleLeadEvent('lead.created', lead)).toBe(false);
  });
  it('paused rules suppress legacy alerts and do not queue', async () => {
    repo.byTrigger.mockResolvedValue({ ...rule, status: 'paused' });
    expect(await AutomationService.handleLeadEvent('lead.created', lead)).toBe(true);
    expect(repo.enqueue).not.toHaveBeenCalled();
  });
  it('does not bypass a configured rule on transient lookup or enqueue failure', async () => {
    repo.byTrigger.mockRejectedValueOnce(new Error('connection timeout'));
    expect(await AutomationService.handleLeadEvent('lead.created', lead)).toBe(true);
    repo.enqueue.mockRejectedValueOnce(new Error('timeout after commit'));
    expect(await AutomationService.handleLeadEvent('lead.created', lead)).toBe(true);
  });
  it('queues active events once through a durable repository key', async () => {
    expect(await AutomationService.handleLeadEvent('lead.created', lead)).toBe(true);
    expect(repo.enqueue).toHaveBeenCalledWith(rule, lead, 'lead:l1:created:u1');
  });
  it('creates in-app notifications only', async () => {
    await AutomationService.execute(run as any);
    expect(notifications.createAutomationNotification).toHaveBeenCalledWith('w1', expect.objectContaining({ recipientId: 'u1', eventKey: 'event1', title: 'New lead added' }));
    expect(repo.finish).toHaveBeenCalledWith(run, 'succeeded', 'Notification saved');
  });
  it('skips stale rule revisions and changed lead owners', async () => {
    repo.get.mockResolvedValueOnce({ ...rule, revision: 2 });
    await AutomationService.execute(run as any);
    expect(notifications.createAutomationNotification).not.toHaveBeenCalled();
    repo.currentLead.mockResolvedValueOnce({ ...lead, ownerId: 'other' });
    await AutomationService.execute(run as any);
    expect(notifications.createAutomationNotification).not.toHaveBeenCalled();
    expect(repo.finish).toHaveBeenLastCalledWith(run, 'skipped', expect.any(String));
  });
  it('respects preferences and membership', async () => {
    notifications.recipient.mockResolvedValueOnce(null);
    await AutomationService.execute(run as any);
    notifications.recipient.mockResolvedValueOnce({ preferences: { notifyNewLead: false } });
    await AutomationService.execute(run as any);
    expect(notifications.createAutomationNotification).not.toHaveBeenCalled();
  });
  it('records safe failure text without leaking provider details', async () => {
    notifications.createAutomationNotification.mockRejectedValue(new Error('private connection details'));
    await AutomationService.execute(run as any);
    expect(repo.finish).toHaveBeenCalledWith(run, 'failed', 'Notification could not be saved. The worker retries up to three times.');
  });
  it('records a revoked recipient at insertion time as skipped', async () => {
    notifications.createAutomationNotification.mockResolvedValue({ status: 'skipped' });
    await AutomationService.execute(run as any);
    expect(repo.finish).toHaveBeenCalledWith(run, 'skipped', 'Owner left the workspace or disabled this notification category.');
  });
});
