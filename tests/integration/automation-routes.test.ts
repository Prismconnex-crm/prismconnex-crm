import { beforeEach, describe, expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({ resolveTenant: vi.fn() }));
const service = vi.hoisted(() => ({ overview: vi.fn(), save: vi.fn(), remove: vi.fn(), dispatch: vi.fn() }));
vi.mock('@/lib/auth/tenant', () => auth);
vi.mock('@/services/automation.service', () => ({ AutomationService: service }));
import { GET, POST } from '@/app/api/automations/route';
import { PATCH, DELETE } from '@/app/api/automations/[id]/route';
import { POST as dispatch } from '@/app/api/automations/dispatch/route';
const tenant = { workspaceId: 'w1', userId: 'u1', role: 'ADMIN', email: 'sample@example.test' };
const input = { name: 'New leads', trigger: 'lead.created', status: 'draft', conditions: {} };
const req = (body: unknown, method = 'POST') => new Request('http://localhost/api/automations', { method, body: JSON.stringify(body) });
beforeEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); auth.resolveTenant.mockResolvedValue(tenant); service.overview.mockResolvedValue({ rules: [] }); service.save.mockResolvedValue({ id: 'r1' }); });
describe('automation routes', () => {
  it('requires authentication for reads and writes', async () => {
    auth.resolveTenant.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(req(input))).status).toBe(401);
    expect((await DELETE(req(null, 'DELETE'), { params: { id: 'r1' } })).status).toBe(401);
    expect(service.save).not.toHaveBeenCalled();
  });
  it('rejects malformed bodies, unsupported actions and injected tenancy', async () => {
    expect((await POST(req({ ...input, workspaceId: 'other' }))).status).toBe(400);
    expect((await POST(req({ ...input, trigger: 'send.email' }))).status).toBe(400);
    expect((await POST(new Request('http://localhost/api/automations', { method: 'POST', body: '{' }))).status).toBe(400);
    expect(service.save).not.toHaveBeenCalled();
  });
  it('passes authenticated tenant and id through on edits and deletion', async () => {
    const update = { ...input, expectedRevision: 1 };
    expect((await PATCH(req(update, 'PATCH'), { params: { id: 'r1' } })).status).toBe(200);
    expect(service.save).toHaveBeenCalledWith(tenant, update, 'r1');
    await DELETE(req(null, 'DELETE'), { params: { id: 'r1' } });
    expect(service.remove).toHaveBeenCalledWith(tenant, 'r1');
    expect((await GET()).headers.get('cache-control')).toBe('private, no-store');
  });
  it('rejects updates without the version seen by the editor', async () => {
    expect((await PATCH(req(input, 'PATCH'), { params: { id: 'r1' } })).status).toBe(400);
    expect(service.save).not.toHaveBeenCalled();
  });
  it('returns actionable missing-migration errors', async () => {
    service.overview.mockRejectedValue({ code: 'P2010', meta: { code: '42P01' } });
    const response = await GET();
    expect(response.status).toBe(503);
    expect((await response.json()).error.details.setupRequired).toBe(true);
  });
  it('protects worker dispatch with the cron secret', async () => {
    vi.stubEnv('CRON_SECRET', 'test-only-secret');
    expect((await dispatch(new Request('http://localhost/dispatch', { method: 'POST' }))).status).toBe(401);
    expect(service.dispatch).not.toHaveBeenCalled();
    service.dispatch.mockResolvedValue({ processed: 0 });
    expect((await dispatch(new Request('http://localhost/dispatch', { method: 'POST', headers: { authorization: 'Bearer test-only-secret' } }))).status).toBe(200);
  });
});
