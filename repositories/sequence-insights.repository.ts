import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';

/**
 * Read-only reporting over Sequence Studio's own tables. Every number comes
 * from stored rows: provider "accepted" is counted as sent, never as
 * delivered; bounces are only those detected in the sender's mailbox.
 */

export type SequenceListQuery = {
  q: string;
  status: 'all' | 'draft' | 'active' | 'paused' | 'completed' | 'archived';
  sort: 'updated' | 'created' | 'name' | 'enrolled' | 'sent' | 'replies';
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
};

export type SequenceListRow = {
  id: string; name: string; status: string; mode: 'graph' | 'linear'; provider: string | null;
  ownerId: string | null; ownerName: string | null; createdAt: string; updatedAt: string;
  steps: number; enrolled: number; inProgress: number; sent: number; replied: number; completed: number;
  pauseReason: string | null;
};

export type HeartbeatRow = { name: string; lastStartedAt: Date | null; lastFinishedAt: Date | null; lastSuccessAt: Date | null; lastError: string | null; lastProcessed: number | null };

const SORTS: Record<SequenceListQuery['sort'], string> = {
  updated: 's."updatedAt"', created: 's."createdAt"', name: 'lower(s.name)', enrolled: 'enrolled', sent: 'sent', replies: 'replied',
};

const iso = (value: Date | string) => new Date(value).toISOString();
const isMissingTable = (error: unknown) => {
  const e = error as { code?: string; meta?: { code?: string } };
  return e.code === 'P2021' || (e.code === 'P2010' && ['42P01', '42703'].includes(e.meta?.code ?? ''));
};

export class SequenceInsightsRepository {
  static async list(workspaceId: string, query: SequenceListQuery): Promise<{ rows: SequenceListRow[]; total: number }> {
    const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`).toLowerCase()}%`;
    const where = [
      Prisma.sql`s."workspaceId"=${workspaceId}`, Prisma.sql`s.config IS NOT NULL`, Prisma.sql`s.status<>'deleted'`,
      query.status === 'all' ? Prisma.sql`s.status<>'archived'` : Prisma.sql`s.status=${query.status}`,
    ];
    if (query.q) where.push(Prisma.sql`lower(s.name) LIKE ${like}`);
    const filter = Prisma.join(where, ' AND ');
    const order = Prisma.raw(`${SORTS[query.sort]} ${query.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, s.id`);
    const [rows, total] = await Promise.all([
      prisma.$queryRaw<SequenceListRow[]>`
        SELECT s.id, s.name, s.status, CASE WHEN s.config->>'mode'='graph' THEN 'graph' ELSE 'linear' END AS mode,
          s.config->>'provider' AS provider, s.config->>'ownerId' AS "ownerId", coalesce(u.name, u.email) AS "ownerName",
          s."createdAt", s."updatedAt", s.config->>'pauseReason' AS "pauseReason",
          CASE WHEN s.config->>'mode'='graph'
            THEN (SELECT count(*) FROM jsonb_array_elements(coalesce(s.config->'graph'->'nodes','[]'::jsonb)) n WHERE n->>'type' NOT IN ('sequence.start','condition','delay','stop'))
            ELSE jsonb_array_length(coalesce(s.config->'steps','[]'::jsonb)) END::int AS steps,
          coalesce(rc.enrolled,0) AS enrolled, coalesce(rc.in_progress,0) AS "inProgress", coalesce(rc.replied,0) AS replied, coalesce(rc.completed,0) AS completed,
          (coalesce(gs.sent,0)+coalesce(ls.sent,0))::int AS sent
        FROM "Sequence" s
        LEFT JOIN "User" u ON u.id=s.config->>'ownerId'
        LEFT JOIN LATERAL (SELECT count(*)::int AS enrolled,
            count(*) FILTER (WHERE r.status IN ('active','processing','review','paused'))::int AS in_progress,
            count(*) FILTER (WHERE r.status='replied')::int AS replied,
            count(*) FILTER (WHERE r.status='completed')::int AS completed
          FROM "SequenceRecipient" r WHERE r."sequenceId"=s.id) rc ON true
        LEFT JOIN LATERAL (SELECT count(*)::int AS sent FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId"
          WHERE r."sequenceId"=s.id AND l."nodeType"='send_email' AND l.status='succeeded') gs ON true
        LEFT JOIN LATERAL (SELECT count(*)::int AS sent FROM "SequenceAttempt" a JOIN "SequenceRecipient" r ON r.id=a."recipientId"
          WHERE r."sequenceId"=s.id AND a.status='accepted') ls ON true
        WHERE ${filter}
        ORDER BY ${order}
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM "Sequence" s WHERE ${filter}`,
    ]);
    return {
      rows: rows.map((r) => ({ ...r, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt) })),
      total: total[0]?.count ?? 0,
    };
  }

  /** Workspace-wide totals for the dashboard cards. */
  static async metrics(workspaceId: string) {
    const [statuses, recipients, sends] = await Promise.all([
      prisma.$queryRaw<{ status: string; count: number }[]>`SELECT status, count(*)::int AS count FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND config IS NOT NULL AND status<>'deleted' GROUP BY status`,
      prisma.$queryRaw<{ enrolled: number; replied: number; bounced: number; meetings: number; unsubscribed: number; emailed: number; completed: number; ended: number }[]>`
        SELECT count(*)::int AS enrolled,
          count(*) FILTER (WHERE r.status='replied')::int AS replied,
          count(*) FILTER (WHERE r.context->>'bounced'='true' OR r.context->>'outcome'='bounced')::int AS bounced,
          count(*) FILTER (WHERE r.context->>'meetingBooked'='true' OR r.context->>'outcome'='meeting_booked')::int AS meetings,
          count(*) FILTER (WHERE r.context->>'outcome'='unsubscribed')::int AS unsubscribed,
          count(*) FILTER (WHERE r.status='completed')::int AS completed,
          count(*) FILTER (WHERE r.status IN ('completed','replied','stopped'))::int AS ended,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "SequenceStepLog" l WHERE l."recipientId"=r.id AND l."nodeType"='send_email' AND l.status='succeeded')
                             OR EXISTS (SELECT 1 FROM "SequenceAttempt" a WHERE a."recipientId"=r.id AND a.status='accepted'))::int AS emailed
        FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId"
        WHERE r."workspaceId"=${workspaceId} AND s.status<>'deleted'`,
      prisma.$queryRaw<{ sent: number; uncertain: number }[]>`
        SELECT ((SELECT count(*) FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId" JOIN "Sequence" s ON s.id=r."sequenceId"
                 WHERE l."workspaceId"=${workspaceId} AND s.status<>'deleted' AND l."nodeType"='send_email' AND l.status='succeeded')
              + (SELECT count(*) FROM "SequenceAttempt" a JOIN "SequenceRecipient" r ON r.id=a."recipientId" JOIN "Sequence" s ON s.id=r."sequenceId"
                 WHERE r."workspaceId"=${workspaceId} AND s.status<>'deleted' AND a.status='accepted'))::int AS sent,
               (SELECT count(*) FROM "SequenceStepLog" l WHERE l."workspaceId"=${workspaceId} AND l."nodeType"='send_email' AND l.status='uncertain')::int AS uncertain`,
    ]);
    const byStatus = Object.fromEntries(statuses.map((s) => [s.status, s.count])) as Record<string, number>;
    return { byStatus, recipients: recipients[0], sends: sends[0] };
  }

  /** Per-sequence analytics for a date range (step logs by update time, recipients by start time). */
  static async analytics(workspaceId: string, sequenceId: string, from: Date, to: Date) {
    const [funnel, steps, variants, lastStepBeforeReply, daily] = await Promise.all([
      prisma.$queryRaw<{ enrolled: number; emailed: number; replied: number; meetings: number; bounced: number; unsubscribed: number; completed: number; stopped: number; review: number; active: number }[]>`
        SELECT count(*)::int AS enrolled,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "SequenceStepLog" l WHERE l."recipientId"=r.id AND l."nodeType"='send_email' AND l.status='succeeded'))::int AS emailed,
          count(*) FILTER (WHERE r.status='replied')::int AS replied,
          count(*) FILTER (WHERE r.context->>'meetingBooked'='true' OR r.context->>'outcome'='meeting_booked')::int AS meetings,
          count(*) FILTER (WHERE r.context->>'bounced'='true' OR r.context->>'outcome'='bounced')::int AS bounced,
          count(*) FILTER (WHERE r.context->>'outcome'='unsubscribed')::int AS unsubscribed,
          count(*) FILTER (WHERE r.status='completed')::int AS completed,
          count(*) FILTER (WHERE r.status='stopped')::int AS stopped,
          count(*) FILTER (WHERE r.status='review')::int AS review,
          count(*) FILTER (WHERE r.status IN ('active','processing','paused'))::int AS active
        FROM "SequenceRecipient" r
        WHERE r."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND r."startedAt">=${from} AND r."startedAt"<${to}`,
      prisma.$queryRaw<{ nodeId: string; nodeType: string; status: string; count: number }[]>`
        SELECT l."nodeId", l."nodeType", l.status, count(*)::int AS count
        FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId"
        WHERE l."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND l."updatedAt">=${from} AND l."updatedAt"<${to}
        GROUP BY l."nodeId", l."nodeType", l.status`,
      prisma.$queryRaw<{ nodeId: string; variant: string; sent: number; replied: number }[]>`
        SELECT l."nodeId", coalesce(l.detail->>'variant','A') AS variant, count(*)::int AS sent,
          count(*) FILTER (WHERE r.status='replied')::int AS replied
        FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId"
        WHERE l."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND l."nodeType"='send_email' AND l.status='succeeded'
          AND l."updatedAt">=${from} AND l."updatedAt"<${to}
        GROUP BY l."nodeId", coalesce(l.detail->>'variant','A')`,
      // The last email each replier received is the step their reply is credited to.
      prisma.$queryRaw<{ nodeId: string; replies: number }[]>`
        SELECT last."nodeId", count(*)::int AS replies FROM "SequenceRecipient" r
        JOIN LATERAL (SELECT l."nodeId" FROM "SequenceStepLog" l WHERE l."recipientId"=r.id AND l."enrollment"=r."enrollment" AND l."nodeType"='send_email' AND l.status='succeeded' ORDER BY l."updatedAt" DESC LIMIT 1) last ON true
        WHERE r."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND r.status='replied' AND r."endedAt">=${from} AND r."endedAt"<${to}
        GROUP BY last."nodeId"`,
      prisma.$queryRaw<{ day: string; sent: number; replies: number }[]>`
        WITH days AS (SELECT generate_series(date_trunc('day', ${from}::timestamp), date_trunc('day', ${to}::timestamp - interval '1 second'), interval '1 day') AS day)
        SELECT to_char(d.day,'YYYY-MM-DD') AS day,
          (SELECT count(*) FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId" WHERE l."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND l."nodeType"='send_email' AND l.status='succeeded' AND date_trunc('day', l."updatedAt")=d.day)::int AS sent,
          (SELECT count(*) FROM "SequenceRecipient" r WHERE r."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND r.status='replied' AND date_trunc('day', r."endedAt")=d.day)::int AS replies
        FROM days d ORDER BY d.day`,
    ]);
    return { funnel: funnel[0], steps, variants, lastStepBeforeReply, daily };
  }

  // ─── Scheduler health ──────────────────────────────────────────────────────

  /** Recipients overdue by more than five minutes: work the scheduler should already have picked up. */
  static async backlog(workspaceId: string): Promise<{ overdue: number; oldestDueAt: string | null }> {
    const rows = await prisma.$queryRaw<{ overdue: number; oldest: Date | null }[]>`
      SELECT count(*)::int AS overdue, min(r."nextAt") AS oldest FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId"
      WHERE r."workspaceId"=${workspaceId} AND r.status='active' AND s.status='active' AND r."nextAt"<CURRENT_TIMESTAMP-INTERVAL '5 minutes'`;
    return { overdue: rows[0]?.overdue ?? 0, oldestDueAt: rows[0]?.oldest ? iso(rows[0].oldest) : null };
  }

  /** Null when the heartbeat table is not migrated yet. */
  static async heartbeat(name: string): Promise<HeartbeatRow | null | 'missing'> {
    try {
      const rows = await prisma.$queryRaw<HeartbeatRow[]>`SELECT name,"lastStartedAt","lastFinishedAt","lastSuccessAt","lastError","lastProcessed" FROM "SequenceSchedulerHeartbeat" WHERE name=${name}`;
      return rows[0] ?? null;
    } catch (error) {
      if (isMissingTable(error)) return 'missing';
      throw error;
    }
  }

  static async beat(name: string, patch: { started?: boolean; succeeded?: { processed: number }; error?: string }) {
    try {
      if (patch.started) {
        await prisma.$executeRaw`INSERT INTO "SequenceSchedulerHeartbeat" (name,"lastStartedAt","updatedAt") VALUES (${name},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT (name) DO UPDATE SET "lastStartedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP`;
      } else if (patch.succeeded) {
        await prisma.$executeRaw`INSERT INTO "SequenceSchedulerHeartbeat" (name,"lastFinishedAt","lastSuccessAt","lastProcessed","updatedAt") VALUES (${name},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,${patch.succeeded.processed},CURRENT_TIMESTAMP) ON CONFLICT (name) DO UPDATE SET "lastFinishedAt"=CURRENT_TIMESTAMP,"lastSuccessAt"=CURRENT_TIMESTAMP,"lastProcessed"=EXCLUDED."lastProcessed","lastError"=NULL,"updatedAt"=CURRENT_TIMESTAMP`;
      } else if (patch.error) {
        await prisma.$executeRaw`INSERT INTO "SequenceSchedulerHeartbeat" (name,"lastFinishedAt","lastError","updatedAt") VALUES (${name},CURRENT_TIMESTAMP,${patch.error.slice(0, 500)},CURRENT_TIMESTAMP) ON CONFLICT (name) DO UPDATE SET "lastFinishedAt"=CURRENT_TIMESTAMP,"lastError"=EXCLUDED."lastError","updatedAt"=CURRENT_TIMESTAMP`;
      }
    } catch {
      // Health reporting must never stop sending; a missing table just means "unknown".
    }
  }
}
