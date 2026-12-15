import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { GraphSequenceConfig, SequenceOnboardingState } from '@/models/sequence-graph';
import { TASK_NODE_TYPES } from '@/models/sequence-graph';

/**
 * Reads for the Sequence Studio getting-started guide and help center (raw SQL like the other
 * sequence repositories), plus one narrow write: merging an onboarding stamp into
 * Sequence.config. The stamp does not bump `revision` or `updatedAt`, so it never conflicts
 * with an editor that has the sequence open and does not reorder the list.
 */
const OPEN = ['active', 'processing', 'review', 'paused'];
const EXECUTED_TYPES = ['send_email', ...TASK_NODE_TYPES];
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));

export type OwnedGraphSequence = { id: string; name: string; status: string; config: GraphSequenceConfig; updatedAt: string };

export class SequenceOnboardingRepository {
  /** Conditional sequences owned by this user, most recently updated first. */
  static async ownedGraph(workspaceId: string, userId: string): Promise<OwnedGraphSequence[]> {
    const rows = await prisma.$queryRaw<OwnedGraphSequence[]>`SELECT id,name,status,config,"updatedAt" FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND status<>'deleted' AND config->>'mode'='graph' AND config->>'ownerId'=${userId} ORDER BY "updatedAt" DESC LIMIT 100`;
    return json(rows);
  }

  static async enrolledCount(workspaceId: string, sequenceId: string): Promise<number> {
    const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId}`;
    return rows[0]?.n ?? 0;
  }

  /** Email and task steps that really ran (the provider accepted, or the outcome is uncertain). */
  static async executedCount(workspaceId: string, sequenceId: string): Promise<number> {
    const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId" WHERE l."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND l."nodeType" IN (${Prisma.join(EXECUTED_TYPES)}) AND l.status IN ('succeeded','uncertain')`;
    return rows[0]?.n ?? 0;
  }

  static async suppressedAmong(workspaceId: string, emails: string[]): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const rows = await prisma.$queryRaw<{ email: string }[]>`SELECT DISTINCT lower(email) AS email FROM "SequenceSuppression" WHERE "workspaceId"=${workspaceId} AND lower(email) IN (${Prisma.join(emails)})`;
    return new Set(rows.map((r) => r.email));
  }

  /** People already in progress in another sequence (skipped when the sequence is exclusive). */
  static async activeElsewhere(workspaceId: string, sequenceId: string, emails: string[]): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const rows = await prisma.$queryRaw<{ email: string }[]>`SELECT DISTINCT lower(data->>'email') AS email FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"<>${sequenceId} AND status IN (${Prisma.join(OPEN)}) AND lower(data->>'email') IN (${Prisma.join(emails)})`;
    return new Set(rows.map((r) => r.email));
  }

  /** Per owned sequence: recipients waiting in review. */
  static async reviewCounts(workspaceId: string, userId: string) {
    return json(await prisma.$queryRaw<{ sequenceId: string; name: string; count: number }[]>`SELECT s.id AS "sequenceId",s.name,count(*)::int AS count FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId" WHERE r."workspaceId"=${workspaceId} AND r.status='review' AND s.status<>'deleted' AND s.config->>'ownerId'=${userId} GROUP BY s.id,s.name ORDER BY count DESC LIMIT 10`);
  }

  static async autoPaused(workspaceId: string, userId: string) {
    return json(await prisma.$queryRaw<{ sequenceId: string; name: string; reason: string }[]>`SELECT id AS "sequenceId",name,config->>'pauseReason' AS reason FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND status='paused' AND coalesce(config->>'pauseReason','')<>'' AND config->>'ownerId'=${userId} LIMIT 10`);
  }

  /** Active sequences with people more than 15 minutes past due: the scheduler is not keeping up. */
  static async stalled(workspaceId: string, userId: string) {
    return json(await prisma.$queryRaw<{ sequenceId: string; name: string; overdue: number }[]>`SELECT s.id AS "sequenceId",s.name,count(*)::int AS overdue FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId" WHERE r."workspaceId"=${workspaceId} AND r.status='active' AND r."nextAt"<CURRENT_TIMESTAMP-INTERVAL '15 minutes' AND s.status='active' AND s.config->>'ownerId'=${userId} GROUP BY s.id,s.name LIMIT 10`);
  }

  /** Failed or uncertain steps in the last 7 days, with the provider's own message. */
  static async recentFailures(workspaceId: string, userId: string) {
    const rows = await prisma.$queryRaw<{ sequenceId: string; name: string; message: string | null; at: Date }[]>`SELECT s.id AS "sequenceId",s.name,l.message,l."updatedAt" AS at FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId" JOIN "Sequence" s ON s.id=r."sequenceId" WHERE l."workspaceId"=${workspaceId} AND l.status IN ('failed','uncertain') AND l."updatedAt">CURRENT_TIMESTAMP-INTERVAL '7 days' AND s.status<>'deleted' AND s.config->>'ownerId'=${userId} ORDER BY l."updatedAt" DESC LIMIT 20`;
    return json(rows).map((r) => ({ sequenceId: r.sequenceId, name: r.name, message: r.message || 'The step failed without a message.', at: new Date(r.at).toISOString() }));
  }

  /** Merges `patch` into config.onboarding of a conditional sequence. */
  static async mark(workspaceId: string, sequenceId: string, patch: SequenceOnboardingState): Promise<boolean> {
    const count = await prisma.$executeRaw`UPDATE "Sequence" SET config=jsonb_set(config,'{onboarding}',coalesce(config->'onboarding','{}'::jsonb)||${JSON.stringify(patch)}::jsonb) WHERE "workspaceId"=${workspaceId} AND id=${sequenceId} AND status<>'deleted' AND config->>'mode'='graph'`;
    return count > 0;
  }
}
