import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), senders: vi.fn() }));
vi.mock('@/lib/auth/tenant', () => ({ resolveTenant: mocks.tenant }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { senders: mocks.senders }, sequenceDispatcherEnabled: () => false }));
import { GET } from '@/app/api/sequences/setup/route';
beforeEach(() => vi.resetAllMocks());
describe('sequence integration setup endpoint', () => {
  it('requires authentication before fetching mailbox status', async () => {
    mocks.tenant.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(mocks.senders).not.toHaveBeenCalled();
  });
  it('uses the authenticated tenant and returns private uncached readiness without querying sequences', async () => {
    const tenant = { workspaceId: 'w1', userId: 'u1', role: 'SALES_REP', email: 'sample@example.test' };
    mocks.tenant.mockResolvedValue(tenant);
    mocks.senders.mockResolvedValue([{ provider: 'gmail', email: 'sample@example.test', ready: true, connected: true, readAccess: true, sendAccess: true }]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.senders).toHaveBeenCalledWith(tenant);
    expect(await res.json()).toMatchObject({ dispatcherEnabled: false, senders: [{ provider: 'gmail', ready: true }] });
  });
});
