import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({
  tenant: vi.fn(),
  list: vi.fn(),
  save: vi.fn(),
  dispatch: vi.fn(),
  senders: vi.fn(),
  detail: vi.fn(),
  action: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/lib/auth/tenant', () => ({ resolveTenant: mocks.tenant }));
vi.mock('@/repositories/sequence.repository', () => ({
  SequenceRepository: { list: mocks.list, detail: mocks.detail },
}));
vi.mock('@/services/sequence.service', () => ({
  SequenceService: { save: mocks.save, senders: mocks.senders, action: mocks.action, remove: mocks.remove },
  sequenceDispatcherEnabled: () => false,
}));
vi.mock('@/services/sequence-dispatch.service', () => ({
  SequenceDispatchService: { dispatch: mocks.dispatch },
}));
import { GET, POST } from '@/app/api/sequences/route';
import { GET as detailGET, DELETE } from '@/app/api/sequences/[id]/route';
import { POST as dispatchPOST } from '@/app/api/sequences/dispatch/route';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.tenant.mockResolvedValue(null);
});
describe('sequence route authorization', () => {
  it('requires a session before deleting and passes the authenticated tenant', async () => {
    const request = new NextRequest('http://localhost/api/sequences/s1', {method:'DELETE'});
    expect((await DELETE(request,{params:{id:'s1'}})).status).toBe(401);
    expect(mocks.remove).not.toHaveBeenCalled();
    const tenant = {workspaceId:'w1',userId:'u1',role:'SALES_REP',email:'owner@example.com'};
    mocks.tenant.mockResolvedValue(tenant);
    mocks.remove.mockResolvedValue(undefined);
    const response = await DELETE(request,{params:{id:'s1'}});
    expect(response.status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith(tenant,'s1');
    expect(await response.json()).toEqual({ok:true});
  });
  it('requires authentication before reading or writing', async () => {
    expect((await GET()).status).toBe(401);
    expect(
      (
        await POST(
          new NextRequest('http://localhost/api/sequences', { method: 'POST', body: '{}' })
        )
      ).status
    ).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('scopes detail lookup to the signed-in workspace', async () => {
    mocks.tenant.mockResolvedValue({ workspaceId: 'safe', userId: 'owner', role: 'SALES_REP' });
    mocks.detail.mockResolvedValue({});
    const res = await detailGET(new NextRequest('http://localhost/api/sequences/foreign'), {
      params: { id: 'foreign' },
    });
    expect(res.status).toBe(200);
    expect(mocks.detail).toHaveBeenCalledWith('safe', 'foreign');
    expect(res.headers.get('Cache-Control')).toContain('no-store');
  });
  it('does not expose SQL errors for a pending migration', async () => {
    mocks.tenant.mockResolvedValue({ workspaceId: 'safe' });
    mocks.list.mockRejectedValue({ code: 'P2010', meta: { code: '42703' } });
    const res = await GET();
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).toContain('database update');
  });
  it('requires the cron bearer secret and rejects ordinary sessions', async () => {
    vi.stubEnv('CRON_SECRET', 'test-secret');
    expect(
      (
        await dispatchPOST(
          new NextRequest('http://localhost/api/sequences/dispatch', { method: 'POST' })
        )
      ).status
    ).toBe(401);
    expect(mocks.dispatch).not.toHaveBeenCalled();
    mocks.dispatch.mockResolvedValue({ processed: 0 });
    expect(
      (
        await dispatchPOST(
          new NextRequest('http://localhost/api/sequences/dispatch', {
            method: 'POST',
            headers: { authorization: 'Bearer test-secret' },
          })
        )
      ).status
    ).toBe(200);
    vi.unstubAllEnvs();
  });
});
