import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), $executeRaw: vi.fn(), lead: { findFirst: vi.fn() } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: db }));
import { AutomationRepository as Repo } from '@/repositories/automation.repository';
const sql = () => db.$queryRaw.mock.calls.at(-1)![0].join('?') as string;
const values = () => db.$queryRaw.mock.calls.at(-1)!.slice(1);
beforeEach(() => { vi.resetAllMocks(); db.$queryRaw.mockResolvedValue([]); db.$executeRaw.mockResolvedValue(1); });
describe('automation storage boundaries', () => {
  it('parameterizes workspace and ids for read/update/delete operations', async () => {
    await Repo.get('workspace-a', "x' OR TRUE --");
    expect(sql()).toContain('"workspaceId"=? AND id=?');
    expect(sql()).not.toContain("x' OR TRUE");
    expect(values()).toEqual(['workspace-a', "x' OR TRUE --"]);
    await expect(Repo.save('workspace-a', { name: 'Rule', trigger: 'lead.created', status: 'active', conditions: {} }, 'foreign-id')).rejects.toMatchObject({ statusCode: 404 });
    expect(sql()).toContain('"workspaceId"=?');
    db.$executeRaw.mockResolvedValue(0);
    await expect(Repo.remove('workspace-a', 'foreign-id')).rejects.toMatchObject({ statusCode: 404 });
  });
  it('refuses a second rule for the same trigger and preserves existing data', async () => {
    await expect(Repo.save('w1', { name: 'Second', trigger: 'lead.created', status: 'active', conditions: {} })).rejects.toMatchObject({ statusCode: 409 });
    expect(sql()).toContain('WHERE "AutomationRule".status=\'deleted\'');
  });
  it('atomically claims with a lease and bounds retry attempts', async () => {
    await Repo.claim();
    expect(sql()).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql()).toContain('attempts < 3');
    expect(sql()).toContain("INTERVAL '5 minutes'");
  });
  it('uses tenant-scoped event uniqueness and current revision when queueing', async () => {
    await Repo.enqueue({ id: 'r1', revision: 2 } as any, { id: 'l1', workspaceId: 'w1' } as any, 'key');
    expect(sql()).toContain('"workspaceId"=? AND status=\'active\' AND revision=?');
    expect(sql()).toContain('ON CONFLICT ("workspaceId","eventKey") DO UPDATE');
    expect(sql()).toContain('WHERE "AutomationRun".status=\'skipped\'');
  });
  it('filters previously handled reminders before limiting the scan', async () => {
    await Repo.dueCandidates();
    expect(sql().indexOf('NOT EXISTS')).toBeLessThan(sql().indexOf('LIMIT 100'));
    expect(sql()).toContain("l.status NOT IN ('CONVERTED','LOST')");
    expect(sql()).toContain('l."workspaceId"=r."workspaceId"');
  });
  it('allows a skipped stale reminder to be queued again, but never a delivered reminder', async () => {
    await Repo.enqueue({ id: 'r1', revision: 2 } as any, { id: 'l1', workspaceId: 'w1' } as any, 'key');
    expect(sql()).toContain('DO UPDATE');
    expect(sql()).toContain('"AutomationRun".status=\'skipped\'');
    expect(sql()).toContain('Lead no longer matches this event.');
    await Repo.dueCandidates();
    expect(sql()).toContain('a.status=\'skipped\'');
  });
  it('guards an edit with the revision the administrator actually viewed', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ id: 'r1' }]);
    await Repo.save('w1', { name: 'Rule', trigger: 'lead.created', status: 'paused', conditions: {} }, 'r1', 3);
    expect(sql()).toContain('AND revision=?');
    expect(values()).toContain(3);
  });
  it('rejects stale edits without overwriting another administrator', async () => {
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'r1', status: 'active', trigger: 'lead.created', revision: 4 }]);
    await expect(Repo.save('w1', { name: 'Old name', trigger: 'lead.created', status: 'paused', conditions: {} }, 'r1', 3)).rejects.toMatchObject({ statusCode: 409 });
  });
});
