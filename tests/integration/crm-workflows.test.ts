import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ find: vi.fn(), company: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { lead: { findFirst: m.find }, discoveryCompany: { findUnique: m.company } } }));
vi.mock('@/services/lead.service', () => ({ LeadService: class { create = m.create; } }));
vi.mock('@/lib/people/data', () => ({ loadPeople: () => [{ id: 'p1', firstName: 'Ada', lastName: 'Test', workEmail: 'ada@example.com', company: 'Example', title: 'Manager', phone: null }] }));
import { connectWorkflowRecord } from '@/services/crm-workflow.service';
const tenant = { workspaceId: 'w1', userId: 'u1', role: 'ADMIN', email: 'u@example.com' };
beforeEach(() => { vi.resetAllMocks(); m.create.mockResolvedValue({ id: 'new' }); });
it('resolves people on the server and assigns imported leads to the caller', async () => {
  await connectWorkflowRecord(tenant, 'person', 'p1');
  expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Ada Test', email: 'ada@example.com', source: 'DISCOVERY', ownerId: 'u1' }), expect.stringContaining('discovery_'));
});
it('reuses existing imports without firing creation again', async () => {
  m.find.mockResolvedValue({ id: 'existing' });
  expect(await connectWorkflowRecord(tenant, 'person', 'p1')).toEqual({ id: 'existing' });
  expect(m.create).not.toHaveBeenCalled();
});
it('scopes lead handoffs to the current workspace', async () => {
  await expect(connectWorkflowRecord(tenant, 'lead', 'foreign')).rejects.toThrow();
  expect(m.find).toHaveBeenCalledWith({ where: { workspaceId: 'w1', id: 'foreign' } });
});
it('rejects missing discovery records and read-only users', async () => {
  await expect(connectWorkflowRecord(tenant, 'person', 'missing')).rejects.toThrow();
  await expect(connectWorkflowRecord({ ...tenant, role: 'VIEWER' }, 'person', 'p1')).rejects.toThrow();
  expect(m.create).not.toHaveBeenCalled();
});
