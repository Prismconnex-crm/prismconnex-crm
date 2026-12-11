import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ tenant: vi.fn(), service: { create: vi.fn(), detail: vi.fn(), save: vi.fn(), remove: vi.fn(), action: vi.fn(), enroll: vi.fn(), recipientAction: vi.fn(), history: vi.fn() } }));
vi.mock('@/lib/auth/tenant', () => ({ resolveTenant: m.tenant }));
vi.mock('@/services/sequence-graph.service', () => ({ SequenceGraphService: m.service }));
import { POST as create } from '@/app/api/sequences/graph/route';
import { GET as detail } from '@/app/api/sequences/graph/[id]/route';
import { POST as act } from '@/app/api/sequences/graph/[id]/actions/route';
import { GET as history } from '@/app/api/sequences/graph/[id]/history/route';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/http/errors';

const req = (body?: unknown, url = 'http://x.test/api') => new NextRequest(url, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined });
beforeEach(() => { vi.resetAllMocks(); m.tenant.mockResolvedValue({ workspaceId: 'w1', userId: 'u1', email: 'a@x.test', role: 'SALES_REP' }); });

describe('graph sequence routes', () => {
  it('rejects anonymous callers with 401', async () => {
    m.tenant.mockResolvedValue(null);
    expect((await create(req({}))).status).toBe(401);
    expect((await detail(req(), { params: { id: 's1' } })).status).toBe(401);
  });

  it('creates (201), reads with no-store, and passes actions through', async () => {
    m.service.create.mockResolvedValue({ id: 's1' });
    expect((await create(req({ name: 'x' }))).status).toBe(201);
    m.service.detail.mockResolvedValue({ sequence: { id: 's1' } });
    const read = await detail(req(), { params: { id: 's1' } });
    expect(read.headers.get('Cache-Control')).toContain('no-store');
    m.service.action.mockResolvedValue({ version: 1 });
    await act(req({ action: 'activate', expectedRevision: 1 }), { params: { id: 's1' } });
    expect(m.service.action).toHaveBeenCalledWith(expect.anything(), 's1', { action: 'activate', expectedRevision: 1 });
  });

  it('returns validation problems as 422 details', async () => {
    m.service.action.mockRejectedValue(new ApiError('Fix the highlighted steps before activating.', 422, { errors: [{ message: 'Add a subject and message', nodeId: 'e1' }] }));
    const res = await act(req({ action: 'activate' }), { params: { id: 's1' } });
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.errors[0].nodeId).toBe('e1');
  });

  it('history requires a recipient id', async () => {
    expect((await history(req(), { params: { id: 's1' } })).status).toBe(400);
    m.service.history.mockResolvedValue([]);
    expect((await history(req(undefined, 'http://x.test/api?recipientId=r1'), { params: { id: 's1' } })).status).toBe(200);
  });

  it('missing tables report setup required (503)', async () => {
    m.service.detail.mockRejectedValue({ code: 'P2010', meta: { code: '42703' } });
    expect((await detail(req(), { params: { id: 's1' } })).status).toBe(503);
  });
});
