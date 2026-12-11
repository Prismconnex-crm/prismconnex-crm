import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn(), handleLeadEvent: vi.fn(), notify: vi.fn(), log: vi.fn(), publish: vi.fn() }));
vi.mock('@/repositories/lead.repository', () => ({ LeadRepository: { create: mocks.create } }));
vi.mock('@/services/automation.service', () => ({ AutomationService: { handleLeadEvent: mocks.handleLeadEvent } }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { create: mocks.notify } }));
vi.mock('@/lib/audit/audit.service', () => ({ AuditService: { log: mocks.log } }));
vi.mock('@/services/webhook.service', () => ({ WebhookService: { publish: mocks.publish } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: {} }));
import { LeadService } from '@/services/lead.service';
const tenant = { workspaceId: 'w1', userId: 'u1', role: 'ADMIN', email: 'sample@example.test' };
beforeEach(() => {
  vi.resetAllMocks(); mocks.notify.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: 'l1', workspaceId: 'w1', fullName: 'Sample', ownerId: 'u1', owner: null, deal: null, status: 'NEW', source: 'MANUAL', createdAt: new Date(), updatedAt: new Date(), nextFollowUpAt: null });
});
describe('lead automation integration', () => {
  it('does not duplicate a lead alert owned by an automation', async () => {
    mocks.handleLeadEvent.mockResolvedValue(true);
    await new LeadService(tenant).create({ fullName: 'Sample', source: 'MANUAL', status: 'NEW', score: 0 });
    expect(mocks.handleLeadEvent).toHaveBeenCalledWith('lead.created', expect.objectContaining({ workspaceId: 'w1', ownerId: 'u1' }));
    expect(mocks.notify).not.toHaveBeenCalled();
  });
  it('preserves the default notification when no active or paused rule owns it', async () => {
    mocks.handleLeadEvent.mockResolvedValue(false);
    await new LeadService(tenant).create({ fullName: 'Sample', source: 'MANUAL', status: 'NEW', score: 0 });
    expect(mocks.notify).toHaveBeenCalledWith(tenant, expect.objectContaining({ eventKey: 'lead:l1:created:u1', recipientId: 'u1' }));
  });
});
