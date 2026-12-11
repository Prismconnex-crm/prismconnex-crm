import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  create: vi.fn(), update: vi.fn(), findById: vi.fn(), emit: vi.fn(), notify: vi.fn(), log: vi.fn(), publish: vi.fn(),
  isMember: vi.fn(), tx: vi.fn(),
}));
vi.mock('@/repositories/lead.repository', () => ({ LeadRepository: { create: mocks.create, update: mocks.update, findById: mocks.findById } }));
vi.mock('@/repositories/workspace-member.repository', () => ({ WorkspaceMemberRepository: { isMember: mocks.isMember } }));
vi.mock('@/services/automation.service', () => ({ AutomationService: { emit: mocks.emit } }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { create: mocks.notify } }));
vi.mock('@/lib/audit/audit.service', () => ({ AuditService: { log: mocks.log } }));
vi.mock('@/services/webhook.service', () => ({ WebhookService: { publish: mocks.publish } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { $transaction: mocks.tx } }));
import { LeadService } from '@/services/lead.service';

const tenant = { workspaceId: 'w1', userId: 'u1', role: 'ADMIN', email: 'sample@example.test' } as never;
const row = (over = {}) => ({
  id: 'l1', workspaceId: 'w1', companyId: null, fullName: 'Sample Person', email: 's@x.test', phone: null, jobTitle: null, companyName: 'Acme',
  ownerId: 'u1', owner: { id: 'u1', name: 'Owner', email: 'o@x.test' }, deal: null, status: 'NEW', source: 'MANUAL', score: 10,
  createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-02T00:00:00Z'), nextFollowUpAt: null, ...over,
});
const events = () => mocks.emit.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.notify.mockResolvedValue(null);
  mocks.emit.mockResolvedValue({ owned: false, enqueued: 0 });
  mocks.isMember.mockResolvedValue(true);
  mocks.create.mockResolvedValue(row());
  mocks.findById.mockResolvedValue(row());
});

describe('lead → automation events', () => {
  it('create emits lead.created with an engine snapshot; an owning rule suppresses the default alert', async () => {
    mocks.emit.mockResolvedValue({ owned: true, enqueued: 1 });
    await new LeadService(tenant).create({ fullName: 'Sample Person', source: 'MANUAL', status: 'NEW', score: 0 });
    expect(events()[0]).toMatchObject({ workspaceId: 'w1', trigger: 'lead.created', lead: { id: 'l1', ownerName: 'Owner', score: 10, companyName: 'Acme' } });
    expect(events()[0].causedBy).toBeUndefined();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('preserves the default notification when no active or paused rule owns it', async () => {
    await new LeadService(tenant).create({ fullName: 'Sample Person', source: 'MANUAL', status: 'NEW', score: 0 });
    expect(mocks.notify).toHaveBeenCalledWith(tenant, expect.objectContaining({ eventKey: 'lead:l1:created:u1', recipientId: 'u1' }));
  });

  it('a status change emits lead.status_changed with the previous status', async () => {
    mocks.update.mockResolvedValue(row({ status: 'QUALIFIED' }));
    await new LeadService(tenant).update('l1', { status: 'QUALIFIED' });
    expect(events()).toContainEqual(expect.objectContaining({ trigger: 'lead.status_changed', previous: expect.objectContaining({ status: 'NEW' }) }));
  });

  it('a score change emits lead.score_changed with the previous score', async () => {
    mocks.update.mockResolvedValue(row({ score: 70 }));
    await new LeadService(tenant).update('l1', { score: 70 });
    expect(events()).toContainEqual(expect.objectContaining({ trigger: 'lead.score_changed', previous: expect.objectContaining({ score: 10 }), lead: expect.objectContaining({ score: 70 }) }));
    expect(events().map((e) => e.trigger)).not.toContain('lead.status_changed');
  });

  it('reassignment emits lead.assigned and keeps the legacy alert when unowned', async () => {
    mocks.update.mockResolvedValue(row({ ownerId: 'u2', owner: { id: 'u2', name: 'Two', email: 't@x.test' } }));
    await new LeadService(tenant).update('l1', { ownerId: 'u2' });
    expect(events()).toContainEqual(expect.objectContaining({ trigger: 'lead.assigned', previous: expect.objectContaining({ ownerId: 'u1' }) }));
    expect(mocks.notify).toHaveBeenCalledWith(tenant, expect.objectContaining({ recipientId: 'u2', type: 'lead.assigned' }));
  });

  it('a save still succeeds if emitting throws', async () => {
    mocks.emit.mockRejectedValue(new Error('boom'));
    mocks.update.mockResolvedValue(row({ status: 'CONTACTED' }));
    await expect(new LeadService(tenant).update('l1', { status: 'CONTACTED' })).resolves.toMatchObject({ id: 'l1' });
  });

  it('changes made by an automation carry the causal chain', async () => {
    const causedBy = { executionId: 'x1', ruleId: 'r1', chain: ['r1'], depth: 1 };
    mocks.update.mockResolvedValue(row({ status: 'QUALIFIED' }));
    await new LeadService(tenant, causedBy).update('l1', { status: 'QUALIFIED' });
    expect(events()[0].causedBy).toEqual(causedBy);
  });

  it('convertToDeal emits deal.created', async () => {
    mocks.tx.mockResolvedValue({ id: 'd1', name: 'Deal' });
    await new LeadService(tenant).convertToDeal('l1', { dealName: 'Deal', amount: 10 });
    expect(events()).toContainEqual(expect.objectContaining({ trigger: 'deal.created', dealId: 'd1', lead: expect.objectContaining({ status: 'CONVERTED' }) }));
  });
});
