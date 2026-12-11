import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(), $executeRaw: vi.fn(), $transaction: vi.fn(),
  lead: { findFirst: vi.fn() }, membership: { findFirst: vi.fn() },
}));
vi.mock('@/lib/db/prisma', () => ({ prisma: db }));
import { AutomationRepository as Repo } from '@/repositories/automation.repository';

type Call = [TemplateStringsArray, ...unknown[]];
const allCalls = () => [...db.$queryRaw.mock.calls, ...db.$executeRaw.mock.calls] as Call[];
const sqlOf = (c: Call) => c[0].join('?');
const last = () => {
  const q = db.$queryRaw.mock.invocationCallOrder.at(-1) ?? 0;
  const e = db.$executeRaw.mock.invocationCallOrder.at(-1) ?? 0;
  return (q > e ? db.$queryRaw.mock.calls.at(-1) : db.$executeRaw.mock.calls.at(-1)) as Call;
};
const sql = () => sqlOf(last());
const values = () => last().slice(1);

const input = {
  name: 'Rule', reentry: { mode: 'once' as const },
  graph: { nodes: [{ id: 't', type: 'lead.created' as const, position: { x: 0, y: 0 }, config: {} }], edges: [] },
};

beforeEach(() => {
  vi.resetAllMocks();
  db.$queryRaw.mockResolvedValue([]);
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
});

describe('automation repository boundaries', () => {
  it('parameterizes workspace and ids, including injection strings', async () => {
    await Repo.get('workspace-a', "x' OR TRUE --");
    expect(sql()).toContain('"workspaceId"=? AND id=?');
    expect(sql()).not.toContain("x' OR TRUE");
    expect(values()).toEqual(['workspace-a', "x' OR TRUE --"]);
    await Repo.list('workspace-a');
    expect(sql()).toContain('"workspaceId"=?');
    await Repo.history('workspace-a', { limit: 20 });
    expect(sql()).toContain('e."workspaceId"=?');
    await Repo.logs('workspace-a', 'x1');
    expect(sql()).toContain('"workspaceId"=?');
  });

  it('update with a stale revision is a 409; a missing rule is a 404', async () => {
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'r1', status: 'active' }]);
    await expect(Repo.update('w1', 'r1', input, 'lead.created', 3)).rejects.toMatchObject({ statusCode: 409 });
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(Repo.update('w1', 'nope', input, 'lead.created', 3)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('enqueue is idempotent per workspace, rule and event key and only for active rules', async () => {
    await Repo.enqueue({ workspaceId: 'w1', ruleId: 'r1', version: 2, eventKey: 'lead:l1', leadId: 'l1', payload: {} as never, depth: 0, causedBy: null });
    expect(sql()).toContain('ON CONFLICT ("workspaceId","ruleId","eventKey") DO NOTHING');
    expect(sql()).toContain("status='active'");
  });

  it('claims atomically with a lease, bounded attempts and paused rules held', async () => {
    await Repo.claim();
    const claimSql = allCalls().map(sqlOf).find((s) => s.includes('FOR UPDATE'))!;
    expect(claimSql).toContain('FOR UPDATE OF e SKIP LOCKED');
    expect(claimSql).toContain('e.attempts < 3');
    expect(claimSql).toContain("INTERVAL '5 minutes'");
    expect(claimSql).toContain("r.status='active'");
  });

  it('claimStep inserts once and only retakes a failed step', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ id: 'log' }]);
    expect(await Repo.claimStep('x1', 'n1', 'notify')).toBe(true);
    expect(sql()).toContain('ON CONFLICT ("executionId","nodeId") DO UPDATE');
    expect(sql()).toContain(`"AutomationExecutionLog".status='failed'`);
    db.$queryRaw.mockResolvedValueOnce([]);
    expect(await Repo.claimStep('x1', 'n1', 'notify')).toBe(false);
  });

  it('softDelete cancels open executions and keeps history', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ id: 'r1' }]);
    await Repo.softDelete('w1', 'r1');
    const cancel = allCalls().map(sqlOf).find((s) => s.includes("status='cancelled'"))!;
    expect(cancel).toContain("status IN ('pending','waiting','awaiting_approval','failed')");
    expect(cancel).toContain('"workspaceId"=?');
    expect(allCalls().map(sqlOf).join('\n')).not.toMatch(/DELETE FROM/);
  });

  it('finish is guarded by the claim', async () => {
    await Repo.finish({ id: 'x1', workspaceId: 'w1', attempts: 1, leaseUntil: '2026-12-11T00:05:00.000Z' } as never, { status: 'succeeded', cursor: null });
    expect(sql()).toContain("status='running'");
    expect(sql()).toContain('"leaseUntil"=?');
  });

  it('publishes a version row and the next number inside one transaction', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ version: 4 }]);
    expect(await Repo.publish('w1', 'r1', 'u1', 2)).toBe(4);
    expect(db.$transaction).toHaveBeenCalled();
    expect(allCalls().map(sqlOf).join('\n')).toContain('INSERT INTO "AutomationRuleVersion"');
  });

  it('upsertJob dedupes on the key and claimJob skips locked rows', async () => {
    await Repo.upsertJob('w1', 'automation.schedule', 'schedule:r1:2026', new Date('2026-12-12T00:00:00Z'), { ruleId: 'r1' });
    expect(sql()).toContain('ON CONFLICT ("dedupeKey") DO NOTHING');
    await Repo.claimJob();
    expect(allCalls().map(sqlOf).find((s) => s.includes('ScheduledJob') && s.includes('FOR UPDATE'))).toContain('SKIP LOCKED');
  });
});
