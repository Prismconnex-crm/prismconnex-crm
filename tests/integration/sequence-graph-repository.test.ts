import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), $executeRaw: vi.fn(), $transaction: vi.fn(), membership: { findFirst: vi.fn() } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: db }));
import { SequenceGraphRepository as Repo } from '@/repositories/sequence-graph.repository';
import { SequenceRepository } from '@/repositories/sequence.repository';

type Call = [TemplateStringsArray, ...unknown[]];
const all = () => [...db.$queryRaw.mock.calls, ...db.$executeRaw.mock.calls] as Call[];
const sqls = () => all().map((c) => c[0].join('?'));
const find = (needle: string) => all().find((c) => c[0].join('?').includes(needle));

const sequence = { id: 's1', workspaceId: 'w1', name: 'Seq', status: 'active', updatedAt: '', config: { mode: 'graph', ownerId: 'u1', provider: 'gmail', publishedVersion: 2, settings: { stopOnReply: true, stopOnStatuses: [], reenroll: { mode: 'after_days', days: 30 }, exclusive: true } } };
const snap = (email: string) => ({ kind: 'lead' as const, sourceId: email, email, firstName: 'A', companyName: 'B' });

beforeEach(() => {
  vi.resetAllMocks();
  db.$queryRaw.mockResolvedValue([]);
  db.$executeRaw.mockResolvedValue(1);
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
});

describe('sequence graph repository', () => {
  it('claims only due recipients of active graph sequences, with a lease', async () => {
    await Repo.claim();
    const select = sqls().find((s) => s.includes('FOR UPDATE OF r SKIP LOCKED'))!;
    expect(select).toContain(`s.config->>'mode'='graph'`);
    expect(select).toContain(`s.status='active'`);
    expect(select).toContain('r."version" IS NOT NULL');
    expect(sqls().some((s) => s.includes(`SET "status"='active'`) && s.includes(`INTERVAL '5 minutes'`))).toBe(true);
  });

  it('legacy claim and auto-complete never touch graph sequences', async () => {
    await SequenceRepository.claim();
    const legacy = sqls();
    expect(legacy.find((s) => s.includes('FOR UPDATE OF r SKIP LOCKED'))).toContain(`IS DISTINCT FROM 'graph'`);
    expect(legacy.find((s) => s.includes(`SET status='completed'`))).toContain(`IS DISTINCT FROM 'graph'`);
    expect(legacy.find((s) => s.includes(`Worker interrupted`))).toContain(`'graph'`);
    vi.resetAllMocks();
    db.$executeRaw.mockResolvedValue(1);
    await SequenceRepository.reconcile('w1');
    expect(sqls()[0]).toContain(`IS DISTINCT FROM 'graph'`);
  });

  it('enroll skips suppressed, already-active elsewhere and current recipients; adds the rest at the start node', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([{ status: 'active', config: sequence.config }]) // lock sequence
      .mockResolvedValueOnce([{ email: 'sup@x.test' }]) // suppressed
      .mockResolvedValueOnce([{ email: 'busy@x.test' }]) // active elsewhere
      .mockResolvedValueOnce([{ id: 'r9', email: 'here@x.test', status: 'active', endedAt: null }]); // existing here
    const out = await Repo.enroll('w1', 's1', [snap('sup@x.test'), snap('busy@x.test'), snap('here@x.test'), snap('new@x.test'), snap('NEW@x.test')], 'start');
    expect(out.added).toBe(1);
    expect(out.skipped.map((s) => s.reason)).toEqual(['suppressed', 'active in another sequence', 'already enrolled']);
    const insert = find('INSERT INTO "SequenceRecipient"')!;
    expect(insert.slice(1)).toEqual(expect.arrayContaining(['s1', 'w1', 'start', 2]));
  });

  it('re-enrolls a completed recipient only after the policy delay, never a replied one', async () => {
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
    db.$queryRaw
      .mockResolvedValueOnce([{ status: 'active', config: sequence.config }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'r1', email: 'a@x.test', status: 'completed', endedAt: old },
        { id: 'r2', email: 'b@x.test', status: 'completed', endedAt: recent },
        { id: 'r3', email: 'c@x.test', status: 'replied', endedAt: old },
      ]);
    const out = await Repo.enroll('w1', 's1', [snap('a@x.test'), snap('b@x.test'), snap('c@x.test')], 'start');
    expect(out.added).toBe(1);
    expect(out.skipped).toEqual([{ email: 'b@x.test', reason: 'enrolled recently' }, { email: 'c@x.test', reason: 'replied' }]);
    expect(find('"enrollment"="enrollment"+1')).toBeTruthy();
  });

  it('refuses enrollment unless the sequence is active', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ status: 'paused', config: sequence.config }]);
    await expect(Repo.enroll('w1', 's1', [snap('a@x.test')], 'start')).rejects.toThrow(/active/);
  });

  it('a step can be claimed once; a failed or deferred row can be retaken; a running row means interrupted', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ id: 'l1' }]);
    expect(await Repo.claimStep({ id: 'r1', workspaceId: 'w1', enrollment: 1 }, { id: 'e1', type: 'send_email' })).toBe('claimed');
    const sql = sqls().at(-1)!;
    expect(sql).toContain('ON CONFLICT ("recipientId","enrollment","nodeId")');
    expect(sql).toContain(`IN ('failed','waiting')`);
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: 'running' }]);
    expect(await Repo.claimStep({ id: 'r1', workspaceId: 'w1', enrollment: 1 }, { id: 'e1', type: 'send_email' })).toBe('interrupted');
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: 'succeeded' }]);
    expect(await Repo.claimStep({ id: 'r1', workspaceId: 'w1', enrollment: 1 }, { id: 'e1', type: 'send_email' })).toBe('done');
  });

  it('a waiting record never overwrites a finished step', async () => {
    await Repo.logSteps({ id: 'r1', workspaceId: 'w1', enrollment: 1 }, [{ nodeId: 'call', nodeType: 'call_task', status: 'waiting', message: 'Waiting for task' }]);
    const sql = sqls().at(-1)!;
    expect(sql).toContain(`WHEN "SequenceStepLog".status IN ('succeeded','skipped','uncertain') AND EXCLUDED.status='waiting'`);
  });

  it('every read is scoped by workspace', async () => {
    await Repo.history('w1', 'r1');
    await Repo.activity('w1', 's1');
    await Repo.versions('w1', 's1');
    for (const call of all()) expect(call[0].join('?')).toContain('"workspaceId"=?');
  });
});
