import { beforeEach, describe, expect, it, vi } from 'vitest';
const tx = vi.hoisted(() => ({ $queryRaw: vi.fn(), user: { findUnique: vi.fn() }, profile: { findUnique: vi.fn() }, notification: { create: vi.fn() }, notificationDelivery: { createMany: vi.fn() } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { $transaction: async (fn: any) => fn(tx) } }));
import { NotificationRepository } from '@/repositories/notification.repository';
const input = { recipientId: 'u1', type: 'lead.created' as const, eventKey: 'event', title: 'New lead' };
beforeEach(() => { vi.resetAllMocks(); tx.$queryRaw.mockResolvedValue([{ id: 'm1' }]); tx.user.findUnique.mockResolvedValue({ supabaseUserId: null }); tx.notification.create.mockResolvedValue({ id: 'n1', ...input, description: null, href: null, readAt: null, createdAt: new Date() }); });
describe('atomic automation notification', () => {
  it('locks current membership in the workspace before inserting', async () => {
    expect((await NotificationRepository.createAutomationNotification('w1', input)).status).toBe('created');
    expect(tx.$queryRaw.mock.calls[0][0].join('?')).toContain('FOR SHARE');
    expect(tx.$queryRaw.mock.calls[0].slice(1)).toEqual(['w1', 'u1']);
    expect(tx.notificationDelivery.createMany).not.toHaveBeenCalled();
  });
  it('skips when membership has been removed', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    expect(await NotificationRepository.createAutomationNotification('w1', input)).toEqual({ status: 'skipped' });
    expect(tx.notification.create).not.toHaveBeenCalled();
  });
  it('checks preferences inside the same transaction', async () => {
    tx.user.findUnique.mockResolvedValue({ supabaseUserId: '00000000-0000-4000-8000-000000000001' });
    tx.profile.findUnique.mockResolvedValue({ notifyNewLead: false });
    expect(await NotificationRepository.createAutomationNotification('w1', input)).toEqual({ status: 'skipped' });
    expect(tx.notification.create).not.toHaveBeenCalled();
  });
  it('separates duplicates from revoked recipients', async () => {
    tx.notification.create.mockRejectedValue({ code: 'P2002' });
    expect(await NotificationRepository.createAutomationNotification('w1', input)).toEqual({ status: 'duplicate' });
  });
});
