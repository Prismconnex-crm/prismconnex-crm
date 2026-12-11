import { beforeEach, describe, expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({ resolveTenant: vi.fn() }));
const service = vi.hoisted(() => ({
  overview: vi.fn(), create: vi.fn(), get: vi.fn(), update: vi.fn(), remove: vi.fn(), activate: vi.fn(), pause: vi.fn(),
  resume: vi.fn(), duplicate: vi.fn(), restore: vi.fn(), versions: vi.fn(), testRun: vi.fn(), executions: vi.fn(),
  execution: vi.fn(), decide: vi.fn(), retry: vi.fn(), dispatch: vi.fn(),
}));
vi.mock('@/lib/auth/tenant', () => auth);
vi.mock('@/services/automation.service', () => ({ AutomationService: service }));
import { NotFoundError } from '@/lib/http/errors';
import { GET, POST } from '@/app/api/automations/route';
import { GET as getOne, PATCH, DELETE } from '@/app/api/automations/[id]/route';
import { POST as act } from '@/app/api/automations/[id]/actions/route';
import { GET as versions } from '@/app/api/automations/[id]/versions/route';
import { POST as test } from '@/app/api/automations/[id]/test/route';
import { GET as executions } from '@/app/api/automations/executions/route';
import { GET as execution, POST as decide } from '@/app/api/automations/executions/[id]/route';
import { POST as dispatch } from '@/app/api/automations/dispatch/route';

const tenant = { workspaceId: 'w1', userId: 'u1', role: 'ADMIN', email: 'sample@example.test' };
const graph = { nodes: [{ id: 't', type: 'lead.created', position: { x: 0, y: 0 }, config: {} }], edges: [] };
const input = { name: 'New leads', reentry: { mode: 'once' }, graph };
const req = (body: unknown, method = 'POST', url = 'http://localhost/api/automations') =>
  new Request(url, { method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
const id = { params: { id: 'r1' } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  auth.resolveTenant.mockResolvedValue(tenant);
  for (const fn of Object.values(service)) fn.mockResolvedValue({ ok: true });
});

describe('automation routes', () => {
  it('requires authentication on every route', async () => {
    auth.resolveTenant.mockResolvedValue(null);
    const results = await Promise.all([
      GET(), POST(req(input)), getOne(req(undefined, 'GET'), id), PATCH(req({ ...input, expectedRevision: 1 }, 'PATCH'), id),
      DELETE(req(undefined, 'DELETE'), id), act(req({ action: 'pause' }), id), versions(req(undefined, 'GET'), id),
      test(req({ leadId: 'l1' }), id), executions(req(undefined, 'GET')), execution(req(undefined, 'GET'), { params: { id: 'x1' } }),
      decide(req({ action: 'retry' }), { params: { id: 'x1' } }),
    ]);
    expect(results.map((r) => r.status)).toEqual(Array(11).fill(401));
    expect(service.create).not.toHaveBeenCalled();
  });

  it('dispatch requires the cron secret', async () => {
    vi.stubEnv('CRON_SECRET', 'secret-value');
    expect((await dispatch(new Request('http://x', { method: 'POST' }))).status).toBe(401);
    expect((await dispatch(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer wrong-value!' } }))).status).toBe(401);
    expect((await dispatch(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer secret-value' } }))).status).toBe(200);
    expect(service.dispatch).toHaveBeenCalledOnce();
  });

  it('rejects malformed bodies and injected tenancy with 400', async () => {
    expect((await POST(req({ ...input, workspaceId: 'other' }))).status).toBe(400);
    expect((await POST(req('{'))).status).toBe(400);
    expect((await POST(req({ ...input, graph: { nodes: [{ id: 't', type: 'send.everything', position: { x: 0, y: 0 }, config: {} }], edges: [] } }))).status).toBe(400);
    expect((await PATCH(req(input, 'PATCH'), id)).status).toBe(400); // missing expectedRevision
    expect((await act(req({ action: 'explode' }), id)).status).toBe(400);
    expect((await decide(req({ action: 'approve' }), { params: { id: 'x1' } })).status).toBe(400); // approve needs nodeId
    expect(service.create).not.toHaveBeenCalled();
  });

  it('passes tenant, id and body through', async () => {
    expect((await POST(req(input))).status).toBe(201);
    expect(service.create).toHaveBeenCalledWith(tenant, expect.objectContaining({ name: 'New leads' }));
    await PATCH(req({ ...input, expectedRevision: 2 }, 'PATCH'), id);
    expect(service.update).toHaveBeenCalledWith(tenant, 'r1', expect.objectContaining({ expectedRevision: 2 }));
    await act(req({ action: 'activate', expectedRevision: 2 }), id);
    expect(service.activate).toHaveBeenCalledWith(tenant, 'r1', 2);
    await act(req({ action: 'restore', expectedRevision: 2, version: 1 }), id);
    expect(service.restore).toHaveBeenCalledWith(tenant, 'r1', 1, 2);
    await test(req({ leadId: 'l1' }), id);
    expect(service.testRun).toHaveBeenCalledWith(tenant, 'r1', 'l1');
    await decide(req({ action: 'approve', nodeId: 'mail' }), { params: { id: 'x1' } });
    expect(service.decide).toHaveBeenCalledWith(tenant, 'x1', 'mail', true);
    await executions(req(undefined, 'GET', 'http://localhost/api/automations/executions?ruleId=r1&status=failed'));
    expect(service.executions).toHaveBeenCalledWith(tenant, expect.objectContaining({ ruleId: 'r1', status: 'failed' }));
  });

  it('activate needs the revision the editor saw', async () => {
    expect((await act(req({ action: 'activate' }), id)).status).toBe(400);
  });

  it('a cross-workspace id is a 404', async () => {
    service.get.mockRejectedValue(new NotFoundError('Automation not found'));
    expect((await getOne(req(undefined, 'GET'), id)).status).toBe(404);
  });

  it('a missing schema is a 503 with setupRequired', async () => {
    service.overview.mockRejectedValue({ code: 'P2010', meta: { code: '42P01' } });
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { details: { setupRequired: true } } });
  });

  it('reads are never cached', async () => {
    for (const res of [await GET(), await getOne(req(undefined, 'GET'), id), await executions(req(undefined, 'GET'))]) {
      expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    }
  });
});
