import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  lead: vi.fn(),
  contact: vi.fn(),
  query: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    lead: { findMany: mocks.lead },
    contact: { findMany: mocks.contact },
    $queryRaw: mocks.query,
    $executeRaw: mocks.execute,
    $transaction: mocks.transaction,
  },
}));
import { SequenceRepository } from '@/repositories/sequence.repository';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.lead.mockResolvedValue([]);
  mocks.contact.mockResolvedValue([]);
});
describe('sequence recipient storage boundaries', () => {
  it('scopes deletion to the owner and workspace, and rejects a missing match', async () => {
    const tenant = {workspaceId:'w',userId:'owner',email:'owner@example.com',role:'SALES_REP'};
    mocks.execute.mockResolvedValue(1);
    await SequenceRepository.remove(tenant,'sequence');
    expect(mocks.execute.mock.calls[0].slice(1)).toEqual(['sequence','w','owner']);
    expect(mocks.execute.mock.calls[0][0].join(' ')).toContain("'deleted'");
    mocks.execute.mockResolvedValue(0);
    await expect(SequenceRepository.remove(tenant,'missing')).rejects.toThrow('Sequence not found');
  });
  it('continues to an eligible sender after deferring a closed sending window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
    const makeRow = (id: string, startHour: number) => ({
      sequence: {
        id,
        workspaceId: 'w',
        config: {
          ownerId: id,
          provider: 'gmail',
          timezone: 'UTC',
          weekdays: [1, 2, 3, 4, 5],
          startHour,
          endHour: 23,
          dailyLimit: 20,
        },
      },
      recipient: {
        id,
        stepIndex: 0,
        startedAt: '2026-12-01T00:00:00',
        nextAt: '2026-12-07T09:00:00',
        updatedAt: '2026-12-01T00:00:00',
      },
    });
    const pending = [makeRow('closed', 18), makeRow('ready', 9)];
    mocks.transaction.mockImplementation((fn) =>
      fn({ $queryRaw: mocks.query, $executeRaw: mocks.execute })
    );
    mocks.execute.mockResolvedValue(1);
    mocks.query.mockImplementation((strings) => {
      const sql = strings.join(' ');
      if (sql.includes('row_to_json')) return Promise.resolve([pending.shift()]);
      if (sql.includes('count(*)')) return Promise.resolve([{ count: 0 }]);
      if (sql.includes('INSERT INTO')) return Promise.resolve([{ id: 'attempt', tries: 1 }]);
      return Promise.resolve([]);
    });
    try {
      const claim = await SequenceRepository.claim();
      expect(claim?.recipient.id).toBe('ready');
      expect(claim?.recipient.startedAt).toBe('2026-12-01T00:00:00.000Z');
    } finally {
      vi.useRealTimers();
    }
  });
  it('rejects missing or foreign recipient IDs instead of silently omitting them', async () => {
    await expect(
      SequenceRepository.resolveRecipients('workspace', [{ kind: 'lead', id: 'other-workspace' }])
    ).rejects.toThrow(/workspace/);
    expect(mocks.lead.mock.calls[0][0].where).toEqual({
      workspaceId: 'workspace',
      id: { in: ['other-workspace'] },
    });
  });
  it('uses server-owned contact data and combines duplicate emails', async () => {
    mocks.lead.mockResolvedValue([
      { id: 'l', email: 'ANA@example.com', fullName: 'Ana A', companyName: 'Acme' },
    ]);
    mocks.contact.mockResolvedValue([
      { id: 'c', email: 'ana@example.com', firstName: 'Ana', company: { name: 'Acme' } },
    ]);
    expect(
      await SequenceRepository.resolveRecipients('w', [
        { kind: 'lead', id: 'l' },
        { kind: 'contact', id: 'c' },
      ])
    ).toEqual([
      {
        kind: 'contact',
        sourceId: 'c',
        email: 'ana@example.com',
        firstName: 'Ana',
        companyName: 'Acme',
      },
    ]);
  });
  it('rejects invalid emails before launch', async () => {
    mocks.lead.mockResolvedValue([{ id: 'l', email: null, fullName: 'Ana' }]);
    await expect(
      SequenceRepository.resolveRecipients('w', [{ kind: 'lead', id: 'l' }])
    ).rejects.toThrow(/email/);
  });
  it('does not overwrite a draft concurrently launched or owned by another member', async () => {
    mocks.execute.mockResolvedValue(0);
    await expect(
      SequenceRepository.save(
        { workspaceId: 'w', userId: 'u', email: 'u@a.com', role: 'SALES_REP' },
        { name: 'Draft', ownerId: 'u' } as never,
        's'
      )
    ).rejects.toThrow(/drafts/);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
