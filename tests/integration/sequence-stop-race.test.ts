import { describe, expect, it, vi } from 'vitest';

/**
 * A stop issued while a worker holds the recipient ('processing') must win:
 * every terminal-stop statement includes 'processing', and finish() only
 * writes while the row is still 'processing'. Checked on the SQL text so it
 * runs without a database.
 */
const { sql, capture } = vi.hoisted(() => {
  const sql: string[] = [];
  const capture = (strings: TemplateStringsArray) => { sql.push(strings.join('?')); return Promise.resolve(1); };
  return { sql, capture };
});
vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    $executeRaw: capture,
    $transaction: (fn: (tx: unknown) => unknown) => fn({ $executeRaw: capture }),
  },
}));
import { SequenceGraphRepository as Repo } from '@/repositories/sequence-graph.repository';

describe('terminal stops beat an in-flight worker', () => {
  it('stop by email, bulk stop, suppression, archive and delete include processing rows', async () => {
    sql.length = 0;
    await Repo.stopByEmail('w1', 's1', 'a@x.test', 'removed');
    await Repo.bulkRecipients('w1', 's1', ['r1'], 'stop');
    await Repo.suppress('w1', 'a@x.test', 'unsubscribed', 'unsubscribed');
    await Repo.archive('w1', 's1');
    await Repo.softDelete('w1', 's1', 'u1');
    const stops = sql.filter((q) => /SET status='stopped'/.test(q));
    expect(stops).toHaveLength(5);
    for (const q of stops) expect(q).toContain("'processing'");
  });

  it('bulk pause leaves in-flight rows alone (their cursor update must not be lost)', async () => {
    sql.length = 0;
    await Repo.bulkRecipients('w1', 's1', ['r1'], 'pause');
    expect(sql[0]).toContain("status='active'");
    expect(sql[0]).not.toContain("'processing'");
  });

  it("finish only writes while the worker still holds the row", async () => {
    sql.length = 0;
    await Repo.finish({ sequence: { workspaceId: 'w1' }, recipient: { id: 'r1', context: {} } } as never, { status: 'active', cursor: 'x' });
    expect(sql[0]).toMatch(/AND status='processing'$/);
  });
});
