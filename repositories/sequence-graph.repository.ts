import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { TenantContext } from '@/lib/auth/tenant';
import { ConflictError, NotFoundError } from '@/lib/http/errors';
import type { StepRecord } from '@/lib/automation/interpreter';
import { utcDatabaseTimestamp } from '@/lib/sequences/workflow';
import type { RecipientSnapshot, SequenceRecipient, SequenceRecord } from '@/models/sequence';
import type { GraphSequenceConfig, SequenceGraph, SequenceVersionDTO, StepLogDTO } from '@/models/sequence-graph';

export type GraphRecipient = SequenceRecipient & {
  cursor: string | null; version: number | null; enrollment: number;
  context: Record<string, string>; endedAt: string | null;
};
export type GraphSequence = Omit<SequenceRecord, 'config'> & { config: GraphSequenceConfig };
export type GraphClaim = { sequence: GraphSequence; recipient: GraphRecipient };
export type RecipientKey = { id: string; workspaceId: string; enrollment: number };
export type RecipientPatch = {
  status: 'active' | 'completed' | 'stopped' | 'replied' | 'review' | 'paused';
  cursor: string | null; nextAt?: Date; note?: string | null; context?: Record<string, string>;
};

/** Still enrolled: blocks duplicates and counts for exclusivity. 'paused' is a per-recipient hold. */
const OPEN = ['active', 'processing', 'review', 'paused'];
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const iso = (value: string | null) => (value ? utcDatabaseTimestamp(value) : null);

function normalise(recipient: GraphRecipient): GraphRecipient {
  return {
    ...recipient,
    startedAt: utcDatabaseTimestamp(recipient.startedAt),
    nextAt: utcDatabaseTimestamp(recipient.nextAt),
    updatedAt: utcDatabaseTimestamp(recipient.updatedAt),
    endedAt: iso(recipient.endedAt),
    context: recipient.context ?? {},
    enrollment: recipient.enrollment ?? 1,
  };
}

/**
 * Raw parameterised SQL for graph sequences (migration 20261211230000), so a
 * stale generated Prisma client still works. Every query is tenant-scoped.
 */
export class SequenceGraphRepository {
  // ─── Sequences and versions ────────────────────────────────────────────────

  static async get(workspaceId: string, id: string): Promise<GraphSequence | null> {
    const rows = await prisma.$queryRaw<GraphSequence[]>`SELECT id,"workspaceId",name,status,config,"updatedAt" FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND id=${id} AND status<>'deleted' AND config->>'mode'='graph'`;
    return rows[0] ? json(rows[0]) : null;
  }

  static async create(tenant: TenantContext, config: GraphSequenceConfig): Promise<string> {
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO "Sequence" ("id","workspaceId","name","status","config","createdAt","updatedAt") VALUES (${id},${tenant.workspaceId},${config.name},'draft',${JSON.stringify(config)}::jsonb,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`;
    return id;
  }

  /** Optimistic: the caller's revision must still be current. */
  static async saveConfig(workspaceId: string, id: string, config: GraphSequenceConfig, expectedRevision: number) {
    const count = await prisma.$executeRaw`UPDATE "Sequence" SET name=${config.name},config=${JSON.stringify(config)}::jsonb,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND status<>'deleted' AND config->>'mode'='graph' AND (config->>'revision')::int=${expectedRevision}`;
    if (!count) throw new ConflictError('This sequence changed since you opened it. Reload to see the latest version.');
  }

  static async setStatus(workspaceId: string, id: string, from: string[], to: string) {
    const count = await prisma.$executeRaw`UPDATE "Sequence" SET status=${to},"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND config->>'mode'='graph' AND status IN (${Prisma.join(from)})`;
    if (!count) throw new ConflictError('Sequence status changed. Refresh and try again.');
  }

  /** Snapshots the draft graph as the next version and points the sequence at it. */
  static async publish(
    workspaceId: string, id: string, expectedRevision: number, publishedById: string,
    patch: Partial<GraphSequenceConfig> = {}, status?: 'active',
  ): Promise<{ version: number; config: GraphSequenceConfig }> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ config: GraphSequenceConfig }[]>`SELECT config FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND id=${id} AND status<>'deleted' AND config->>'mode'='graph' FOR UPDATE`;
      if (!rows[0]) throw new NotFoundError('Sequence not found');
      if (rows[0].config.revision !== expectedRevision) throw new ConflictError('This sequence changed since you opened it. Reload to see the latest version.');
      const max = await tx.$queryRaw<{ max: number | null }[]>`SELECT max(version)::int AS max FROM "SequenceVersion" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${id}`;
      const version = (max[0]?.max ?? 0) + 1;
      const config: GraphSequenceConfig = { ...rows[0].config, ...patch, publishedVersion: version, revision: expectedRevision + 1 };
      await tx.$executeRaw`INSERT INTO "SequenceVersion" (id,"sequenceId","workspaceId",version,graph,settings,"publishedById") VALUES (${randomUUID()},${id},${workspaceId},${version},${JSON.stringify(config.graph)}::jsonb,${JSON.stringify(config.settings)}::jsonb,${publishedById})`;
      if (status) await tx.$executeRaw`UPDATE "Sequence" SET config=${JSON.stringify(config)}::jsonb,status=${status},"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id}`;
      else await tx.$executeRaw`UPDATE "Sequence" SET config=${JSON.stringify(config)}::jsonb,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id}`;
      return { version, config };
    });
  }

  static async versions(workspaceId: string, sequenceId: string): Promise<SequenceVersionDTO[]> {
    const rows = await prisma.$queryRaw<{ version: number; createdAt: string; publishedById: string | null; graph: SequenceGraph }[]>`SELECT version,"createdAt","publishedById",graph FROM "SequenceVersion" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} ORDER BY version DESC LIMIT 50`;
    return rows.map((r) => ({ version: r.version, publishedAt: new Date(r.createdAt).toISOString(), publishedById: r.publishedById, graph: r.graph }));
  }

  static async version(workspaceId: string, sequenceId: string, version: number): Promise<{ graph: SequenceGraph; settings: GraphSequenceConfig['settings'] } | null> {
    const rows = await prisma.$queryRaw<{ graph: SequenceGraph; settings: GraphSequenceConfig['settings'] }[]>`SELECT graph,settings FROM "SequenceVersion" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND version=${version}`;
    return rows[0] ?? null;
  }

  // ─── Enrollment ────────────────────────────────────────────────────────────

  /**
   * Adds recipients at the start node of the live version. Skips suppressed
   * emails, people active in another sequence (when exclusive), people already
   * in this sequence, and re-enrollment the policy does not allow.
   */
  static async enroll(workspaceId: string, sequenceId: string, recipients: RecipientSnapshot[], startNode: string) {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ status: string; config: GraphSequenceConfig }[]>`SELECT status,config FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND id=${sequenceId} AND config->>'mode'='graph' FOR UPDATE`;
      const sequence = rows[0];
      if (!sequence) throw new NotFoundError('Sequence not found');
      if (sequence.status !== 'active' || !sequence.config.publishedVersion) throw new ConflictError('Recipients can only be added to an active sequence');
      const version = sequence.config.publishedVersion;
      const settings = sequence.config.settings;

      const unique = Array.from(new Map(recipients.map((r) => [r.email.trim().toLowerCase(), { ...r, email: r.email.trim().toLowerCase() }])).values());
      const skipped: { email: string; reason: string }[] = [];
      if (!unique.length) return { added: 0, skipped };
      const emails = unique.map((r) => r.email);

      const suppressed = new Set((await tx.$queryRaw<{ email: string }[]>`SELECT lower(email) AS email FROM "SequenceSuppression" WHERE "workspaceId"=${workspaceId} AND lower(email) IN (${Prisma.join(emails)})`).map((r) => r.email));
      const elsewhere = settings.exclusive
        ? new Set((await tx.$queryRaw<{ email: string }[]>`SELECT DISTINCT lower(data->>'email') AS email FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"<>${sequenceId} AND status IN (${Prisma.join(OPEN)}) AND lower(data->>'email') IN (${Prisma.join(emails)})`).map((r) => r.email))
        : new Set<string>();
      const existing = new Map((await tx.$queryRaw<{ id: string; email: string; status: string; endedAt: string | null }[]>`SELECT id,lower(data->>'email') AS email,status,"endedAt" FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND lower(data->>'email') IN (${Prisma.join(emails)})`).map((r) => [r.email, r]));

      let added = 0;
      for (const recipient of unique) {
        if (suppressed.has(recipient.email)) { skipped.push({ email: recipient.email, reason: 'suppressed' }); continue; }
        if (elsewhere.has(recipient.email)) { skipped.push({ email: recipient.email, reason: 'active in another sequence' }); continue; }
        const row = existing.get(recipient.email);
        if (row) {
          if (OPEN.includes(row.status)) { skipped.push({ email: recipient.email, reason: 'already enrolled' }); continue; }
          if (row.status === 'replied') { skipped.push({ email: recipient.email, reason: 'replied' }); continue; }
          if (settings.reenroll.mode !== 'after_days') { skipped.push({ email: recipient.email, reason: 'already enrolled before' }); continue; }
          const ended = row.endedAt ? new Date(utcDatabaseTimestamp(row.endedAt)).getTime() : 0;
          if (Date.now() - ended < settings.reenroll.days * 86_400_000) { skipped.push({ email: recipient.email, reason: 'enrolled recently' }); continue; }
          await tx.$executeRaw`UPDATE "SequenceRecipient" SET status='active',data=${JSON.stringify(recipient)}::jsonb,cursor=${startNode},version=${version},"enrollment"="enrollment"+1,context='{}'::jsonb,"nextAt"=CURRENT_TIMESTAMP,"startedAt"=CURRENT_TIMESTAMP,"endedAt"=NULL,note=NULL,"updatedAt"=CURRENT_TIMESTAMP WHERE id=${row.id} AND "workspaceId"=${workspaceId}`;
          added++;
          continue;
        }
        const inserted = await tx.$executeRaw`INSERT INTO "SequenceRecipient" (id,"sequenceId","workspaceId",data,status,"stepIndex","nextAt",cursor,version,"enrollment",context) VALUES (${randomUUID()},${sequenceId},${workspaceId},${JSON.stringify(recipient)}::jsonb,'active',0,CURRENT_TIMESTAMP,${startNode},${version},1,'{}'::jsonb) ON CONFLICT DO NOTHING`;
        if (inserted) added++;
        else skipped.push({ email: recipient.email, reason: 'already enrolled' });
      }
      return { added, skipped };
    }, { timeout: 30000 });
  }

  // ─── Dispatch ──────────────────────────────────────────────────────────────

  /** Claims one due recipient of an active graph sequence for five minutes. */
  static async claim(): Promise<GraphClaim | null> {
    return prisma.$transaction(async (tx) => {
      // Steps are claimed individually, so an expired lease simply runs again.
      await tx.$executeRaw`UPDATE "SequenceRecipient" SET "status"='active',"updatedAt"=CURRENT_TIMESTAMP WHERE "status"='processing' AND "version" IS NOT NULL AND "updatedAt"<CURRENT_TIMESTAMP-INTERVAL '5 minutes'`;
      const rows = await tx.$queryRaw<{ recipient: GraphRecipient; sequence: GraphSequence }[]>`SELECT row_to_json(r) AS recipient,row_to_json(s) AS sequence FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId" AND s."workspaceId"=r."workspaceId" WHERE r.status='active' AND r."version" IS NOT NULL AND s.status='active' AND s.config->>'mode'='graph' AND r."nextAt"<=CURRENT_TIMESTAMP ORDER BY r."nextAt" LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
      if (!rows[0]) return null;
      const { recipient, sequence } = json(rows[0]);
      await tx.$executeRaw`UPDATE "SequenceRecipient" SET status='processing',"updatedAt"=CURRENT_TIMESTAMP WHERE id=${recipient.id}`;
      return { sequence, recipient: normalise(recipient) };
    }, { timeout: 20000 });
  }

  /**
   * Reply watch: claims one recipient who finished the flow in the last
   * `windowDays` (at least an hour ago) and is due a mailbox check. The claim
   * itself moves "nextAt" forward by `everyHours`, so concurrent workers never
   * check the same person twice and a failed check simply waits for the next
   * slot. Read-only towards the prospect: nothing is ever sent from here.
   */
  static async claimReplyWatch(windowDays = 14, everyHours = 12): Promise<GraphClaim | null> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ recipient: GraphRecipient; sequence: GraphSequence }[]>`SELECT row_to_json(r) AS recipient,row_to_json(s) AS sequence FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId" AND s."workspaceId"=r."workspaceId" WHERE r.status='completed' AND r."version" IS NOT NULL AND r.context->>'outcome'='completed' AND r."nextAt"<=CURRENT_TIMESTAMP AND r."endedAt"<CURRENT_TIMESTAMP-INTERVAL '1 hour' AND r."endedAt">CURRENT_TIMESTAMP-make_interval(days=>${windowDays}::int) AND s.status IN ('active','completed') AND s.config->>'mode'='graph' ORDER BY r."nextAt" LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
      if (!rows[0]) return null;
      const { recipient, sequence } = json(rows[0]);
      await tx.$executeRaw`UPDATE "SequenceRecipient" SET "nextAt"=CURRENT_TIMESTAMP+make_interval(hours=>${everyHours}::int) WHERE id=${recipient.id}`;
      return { sequence, recipient: normalise(recipient) };
    }, { timeout: 20000 });
  }

  /** A finished recipient replied after all: record it (only from 'completed', so it happens once). */
  static async markRepliedAfterCompletion(key: RecipientKey, note: string, context: Record<string, string>): Promise<boolean> {
    const count = await prisma.$executeRaw`UPDATE "SequenceRecipient" SET status='replied',note=${note},context=${JSON.stringify(context)}::jsonb,"endedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE id=${key.id} AND "workspaceId"=${key.workspaceId} AND "enrollment"=${key.enrollment} AND status='completed'`;
    return count > 0;
  }

  static async completedNodes(key: RecipientKey): Promise<Set<string>> {
    const rows = await prisma.$queryRaw<{ nodeId: string }[]>`SELECT "nodeId" FROM "SequenceStepLog" WHERE "workspaceId"=${key.workspaceId} AND "recipientId"=${key.id} AND "enrollment"=${key.enrollment} AND status IN ('succeeded','skipped')`;
    return new Set(rows.map((r) => r.nodeId));
  }

  /**
   * Claims a step's log row. A failed or deferred row can be retaken; an
   * existing 'running' row means a worker stopped mid-step ("interrupted").
   */
  static async claimStep(key: RecipientKey, node: { id: string; type: string }): Promise<'claimed' | 'done' | 'interrupted'> {
    const rows = await prisma.$queryRaw<{ id: string }[]>`INSERT INTO "SequenceStepLog" (id,"recipientId","workspaceId","enrollment","nodeId","nodeType",status) VALUES (${randomUUID()},${key.id},${key.workspaceId},${key.enrollment},${node.id},${node.type},'running') ON CONFLICT ("recipientId","enrollment","nodeId") DO UPDATE SET status='running',attempts="SequenceStepLog".attempts+(CASE WHEN "SequenceStepLog".status='failed' THEN 1 ELSE 0 END),"updatedAt"=CURRENT_TIMESTAMP WHERE "SequenceStepLog".status IN ('failed','waiting') RETURNING id`;
    if (rows[0]) return 'claimed';
    const current = await prisma.$queryRaw<{ status: string }[]>`SELECT status FROM "SequenceStepLog" WHERE "workspaceId"=${key.workspaceId} AND "recipientId"=${key.id} AND "enrollment"=${key.enrollment} AND "nodeId"=${node.id}`;
    return current[0]?.status === 'running' ? 'interrupted' : 'done';
  }

  static async attempts(key: RecipientKey, nodeId: string): Promise<number> {
    const rows = await prisma.$queryRaw<{ attempts: number }[]>`SELECT attempts FROM "SequenceStepLog" WHERE "workspaceId"=${key.workspaceId} AND "recipientId"=${key.id} AND "enrollment"=${key.enrollment} AND "nodeId"=${nodeId}`;
    return rows[0]?.attempts ?? 0;
  }

  /** Writes the run's step records; a 'waiting' record never downgrades a finished step. */
  static async logSteps(key: RecipientKey, steps: StepRecord[]) {
    for (const step of steps) {
      const status = step.status === 'awaiting_approval' ? 'waiting' : step.status;
      await prisma.$executeRaw`INSERT INTO "SequenceStepLog" (id,"recipientId","workspaceId","enrollment","nodeId","nodeType",status,message,detail) VALUES (${randomUUID()},${key.id},${key.workspaceId},${key.enrollment},${step.nodeId},${step.nodeType},${status},${step.message.slice(0, 1000)},${step.detail === undefined ? null : JSON.stringify(step.detail)}::jsonb) ON CONFLICT ("recipientId","enrollment","nodeId") DO UPDATE SET status=CASE WHEN "SequenceStepLog".status IN ('succeeded','skipped','uncertain') AND EXCLUDED.status='waiting' THEN "SequenceStepLog".status ELSE EXCLUDED.status END,message=EXCLUDED.message,detail=EXCLUDED.detail,"updatedAt"=CURRENT_TIMESTAMP`;
    }
  }

  /** Lease-guarded: only the worker holding 'processing' can finish the recipient. */
  static async finish(claim: GraphClaim, patch: RecipientPatch) {
    const ended = ['completed', 'stopped', 'replied'].includes(patch.status);
    const context = JSON.stringify(patch.context ?? claim.recipient.context ?? {});
    await prisma.$executeRaw`UPDATE "SequenceRecipient" SET status=${patch.status},cursor=${patch.cursor},"nextAt"=${patch.nextAt ?? new Date()},note=${patch.note ?? null},context=${context}::jsonb,"endedAt"=${ended ? new Date() : null},"updatedAt"=CURRENT_TIMESTAMP WHERE id=${claim.recipient.id} AND "workspaceId"=${claim.sequence.workspaceId} AND status='processing'`;
  }

  // ─── Owner actions ─────────────────────────────────────────────────────────

  static async recipient(workspaceId: string, sequenceId: string, recipientId: string): Promise<GraphRecipient | null> {
    const rows = await prisma.$queryRaw<GraphRecipient[]>`SELECT * FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND id=${recipientId} AND version IS NOT NULL`;
    return rows[0] ? normalise(json(rows[0])) : null;
  }

  static async updateRecipient(workspaceId: string, recipientId: string, from: string[], patch: RecipientPatch) {
    const ended = ['completed', 'stopped', 'replied'].includes(patch.status);
    const count = await prisma.$executeRaw`UPDATE "SequenceRecipient" SET status=${patch.status},cursor=${patch.cursor},"nextAt"=${patch.nextAt ?? new Date()},note=${patch.note ?? null},"endedAt"=${ended ? new Date() : null},"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${recipientId} AND status IN (${Prisma.join(from)})`;
    if (!count) throw new ConflictError('Recipient status changed. Refresh and try again.');
  }

  /**
   * Stops a person's open enrollment in one sequence (Automation "remove from sequence").
   * Like every terminal stop here it also takes 'processing' rows: the worker's
   * finish() only writes while the row is still 'processing', so the stop wins and
   * no later step runs (a step already in flight completes). Pause does not.
   */
  static async stopByEmail(workspaceId: string, sequenceId: string, email: string, note: string) {
    return prisma.$executeRaw`UPDATE "SequenceRecipient" SET status='stopped',note=${note},"endedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND lower(data->>'email')=${email.trim().toLowerCase()} AND status IN ('active','processing','review','paused')`;
  }

  static async stepStatus(key: RecipientKey, nodeId: string): Promise<string | null> {
    const rows = await prisma.$queryRaw<{ status: string }[]>`SELECT status FROM "SequenceStepLog" WHERE "workspaceId"=${key.workspaceId} AND "recipientId"=${key.id} AND "enrollment"=${key.enrollment} AND "nodeId"=${nodeId}`;
    return rows[0]?.status ?? null;
  }

  /** Owner chose to move past a step (e.g. an uncertain send they checked). */
  static async markSkipped(key: RecipientKey, node: { id: string; type: string }, message: string) {
    await prisma.$executeRaw`INSERT INTO "SequenceStepLog" (id,"recipientId","workspaceId","enrollment","nodeId","nodeType",status,message) VALUES (${randomUUID()},${key.id},${key.workspaceId},${key.enrollment},${node.id},${node.type},'skipped',${message}) ON CONFLICT ("recipientId","enrollment","nodeId") DO UPDATE SET status='skipped',message=EXCLUDED.message,"updatedAt"=CURRENT_TIMESTAMP`;
  }

  /** Soft delete keeps history; open recipients stop so nothing else is sent. */
  static async softDelete(workspaceId: string, id: string, ownerId: string) {
    await prisma.$transaction(async (tx) => {
      const count = await tx.$executeRaw`UPDATE "Sequence" SET status='deleted',"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND config->>'mode'='graph' AND config->>'ownerId'=${ownerId} AND status<>'deleted'`;
      if (!count) throw new NotFoundError('Sequence not found');
      await tx.$executeRaw`UPDATE "SequenceRecipient" SET status='stopped',note='Sequence deleted',"endedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${id} AND status IN ('active','processing','review','paused')`;
    });
  }

  /** The system paused a live sequence (e.g. its mailbox disconnected); the reason shows in the UI. */
  static async pauseForSystem(workspaceId: string, id: string, reason: string): Promise<boolean> {
    const count = await prisma.$executeRaw`UPDATE "Sequence" SET status='paused',config=jsonb_set(config,'{pauseReason}',to_jsonb(${reason}::text)),"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND status='active' AND config->>'mode'='graph'`;
    return count > 0;
  }

  static async resume(workspaceId: string, id: string) {
    const count = await prisma.$executeRaw`UPDATE "Sequence" SET status='active',config=config-'pauseReason',"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND status='paused' AND config->>'mode'='graph'`;
    if (!count) throw new ConflictError('Sequence status changed. Refresh and try again.');
  }

  /** Recipients waiting for an event-relative step are re-checked now (after the event date changed). */
  static async wakeEventWaiters(workspaceId: string, sequenceId: string) {
    return prisma.$executeRaw`UPDATE "SequenceRecipient" SET "nextAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND status='active' AND context->>'eventWait' IS NOT NULL`;
  }

  /** Archive keeps everything but stops open recipients; unarchive returns live sequences as paused. */
  static async archive(workspaceId: string, id: string) {
    await prisma.$transaction(async (tx) => {
      const count = await tx.$executeRaw`UPDATE "Sequence" SET config=jsonb_set(config,'{archivedFrom}',to_jsonb(status)),status='archived',"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND config->>'mode'='graph' AND status IN ('draft','active','paused','completed')`;
      if (!count) throw new ConflictError('Sequence status changed. Refresh and try again.');
      await tx.$executeRaw`UPDATE "SequenceRecipient" SET status='stopped',note='Sequence archived',"endedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${id} AND status IN ('active','processing','review','paused')`;
    });
  }

  static async unarchive(workspaceId: string, id: string) {
    const count = await prisma.$executeRaw`UPDATE "Sequence" SET status=CASE WHEN config->>'archivedFrom'='draft' THEN 'draft' WHEN config->>'archivedFrom'='completed' THEN 'completed' ELSE 'paused' END,config=config-'archivedFrom',"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND status='archived' AND config->>'mode'='graph'`;
    if (!count) throw new ConflictError('Sequence status changed. Refresh and try again.');
  }

  /** When this sequence last started or finished a send (for the gap between emails). */
  static async lastSendAt(workspaceId: string, sequenceId: string): Promise<Date | null> {
    const rows = await prisma.$queryRaw<{ at: Date | null }[]>`SELECT max(l."updatedAt") AS at FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId" WHERE l."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND l."nodeType"='send_email' AND l.status IN ('running','succeeded','uncertain')`;
    const at = rows[0]?.at;
    return at ? new Date(utcDatabaseTimestamp(new Date(at).toISOString())) : null;
  }

  /** A meeting with this person on the workspace calendar, created after `since`. */
  static async meetingSince(workspaceId: string, email: string, since: Date): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM "WorkspaceCalendarEvent" e WHERE e."workspaceId"=${workspaceId} AND e."createdAt">=${since} AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(e.data->'attendees','[]'::jsonb)) a WHERE lower(a->>'email')=${email.trim().toLowerCase()}) LIMIT 1`;
    return rows.length > 0;
  }

  /** Workspace-wide block (unsubscribe, hard bounce) and stop every open enrollment of the address. */
  static async suppress(workspaceId: string, email: string, note: string, outcome: 'bounced' | 'unsubscribed' = 'bounced') {
    const address = email.trim().toLowerCase();
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO "SequenceSuppression" ("workspaceId","email") VALUES (${workspaceId},${address}) ON CONFLICT DO NOTHING`;
      return tx.$executeRaw`UPDATE "SequenceRecipient" SET status='stopped',note=${note},context=jsonb_set(COALESCE(context,'{}'::jsonb),'{outcome}',to_jsonb(${outcome}::text)),"endedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND lower(data->>'email')=${address} AND status IN ('active','processing','review','paused')`;
    });
  }

  /** Bulk pause / resume / stop; each row only moves from a status the action applies to. */
  static async bulkRecipients(workspaceId: string, sequenceId: string, ids: string[], action: 'pause' | 'resume' | 'stop'): Promise<number> {
    if (!ids.length) return 0;
    if (action === 'pause') return prisma.$executeRaw`UPDATE "SequenceRecipient" SET status='paused',note='Paused by sequence owner',"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND id IN (${Prisma.join(ids)}) AND status='active' AND version IS NOT NULL`;
    if (action === 'resume') return prisma.$executeRaw`UPDATE "SequenceRecipient" SET status='active',note='Resumed by sequence owner',"nextAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND id IN (${Prisma.join(ids)}) AND status='paused' AND version IS NOT NULL`;
    return prisma.$executeRaw`UPDATE "SequenceRecipient" SET status='stopped',cursor=NULL,note='Stopped by sequence owner',"endedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} AND id IN (${Prisma.join(ids)}) AND status IN ('active','processing','review','paused') AND version IS NOT NULL`;
  }

  /** One page of recipients with search and a status filter. */
  static async recipientPage(workspaceId: string, sequenceId: string, query: { q: string; status: string; page: number; pageSize: number }) {
    const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`).toLowerCase()}%`;
    const search = query.q ? Prisma.sql`AND (lower(data->>'email') LIKE ${like} OR lower(coalesce(data->>'firstName','')) LIKE ${like} OR lower(coalesce(data->>'companyName','')) LIKE ${like})` : Prisma.empty;
    const status = query.status === 'all' ? Prisma.empty : query.status === 'active' ? Prisma.sql`AND status IN ('active','processing')` : Prisma.sql`AND status=${query.status}`;
    const where = Prisma.sql`"workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} ${search} ${status}`;
    const [rows, total, counts] = await Promise.all([
      prisma.$queryRaw<GraphRecipient[]>`SELECT * FROM "SequenceRecipient" WHERE ${where} ORDER BY "updatedAt" DESC, id LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM "SequenceRecipient" WHERE ${where}`,
      prisma.$queryRaw<{ status: string; count: number }[]>`SELECT status,count(*)::int AS count FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} GROUP BY status`,
    ]);
    return { recipients: json(rows).map(normalise), total: total[0]?.count ?? 0, counts: Object.fromEntries(counts.map((c) => [c.status, c.count])) as Record<string, number> };
  }

  // ─── History ───────────────────────────────────────────────────────────────

  static async history(workspaceId: string, recipientId: string): Promise<StepLogDTO[]> {
    const rows = await prisma.$queryRaw<StepLogDTO[]>`SELECT id,"recipientId","enrollment","nodeId","nodeType",status,message,attempts,"createdAt","updatedAt" FROM "SequenceStepLog" WHERE "workspaceId"=${workspaceId} AND "recipientId"=${recipientId} ORDER BY "enrollment" DESC,"createdAt" ASC LIMIT 200`;
    return rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString() }));
  }

  static async activity(workspaceId: string, sequenceId: string, limit = 100): Promise<(StepLogDTO & { email: string })[]> {
    const rows = await prisma.$queryRaw<(StepLogDTO & { email: string })[]>`SELECT l.id,l."recipientId",l."enrollment",l."nodeId",l."nodeType",l.status,l.message,l.attempts,l."createdAt",l."updatedAt",r.data->>'email' AS email FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId" WHERE l."workspaceId"=${workspaceId} AND r."sequenceId"=${sequenceId} AND l.status NOT IN ('branch') ORDER BY l."updatedAt" DESC LIMIT ${limit}`;
    return rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString() }));
  }

  static async recipients(workspaceId: string, sequenceId: string): Promise<GraphRecipient[]> {
    const rows = await prisma.$queryRaw<GraphRecipient[]>`SELECT * FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${sequenceId} ORDER BY "updatedAt" DESC LIMIT 500`;
    return json(rows).map(normalise);
  }

  // ─── Sending guards ────────────────────────────────────────────────────────

  /** Graph-sequence sends from one mailbox in the last 24 h. */
  static async graphSentToday(workspaceId: string, ownerId: string, provider: string): Promise<number> {
    const rows = await prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM "SequenceStepLog" l JOIN "SequenceRecipient" r ON r.id=l."recipientId" JOIN "Sequence" s ON s.id=r."sequenceId" WHERE l."workspaceId"=${workspaceId} AND l."nodeType"='send_email' AND l.status IN ('running','succeeded','uncertain') AND l."updatedAt">CURRENT_TIMESTAMP-INTERVAL '24 hours' AND s.config->>'ownerId'=${ownerId} AND s.config->>'provider'=${provider}`;
    return rows[0]?.count ?? 0;
  }

  /** Linear attempts + graph sends: one daily limit per mailbox. */
  static async sentToday(workspaceId: string, ownerId: string, provider: string): Promise<number> {
    const legacy = await prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM "SequenceAttempt" a JOIN "SequenceRecipient" r ON r.id=a."recipientId" JOIN "Sequence" s ON s.id=r."sequenceId" WHERE s."workspaceId"=${workspaceId} AND s."config"->>'ownerId'=${ownerId} AND s."config"->>'provider'=${provider} AND a."updatedAt">CURRENT_TIMESTAMP-INTERVAL '24 hours' AND a.status IN ('checking','sending','accepted','review')`;
    return (legacy[0]?.count ?? 0) + (await this.graphSentToday(workspaceId, ownerId, provider));
  }

  static async isSuppressed(workspaceId: string, email: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM "SequenceSuppression" WHERE "workspaceId"=${workspaceId} AND lower(email)=${email.trim().toLowerCase()} LIMIT 1`;
    return rows.length > 0;
  }

  // ─── Tasks ─────────────────────────────────────────────────────────────────

  /** Deterministic id: a retried step never creates a second task. */
  static async createTask(input: { id: string; workspaceId: string; ownerId: string; title: string; dueAt: Date; leadId: string | null }) {
    await prisma.$executeRaw`INSERT INTO "Task" (id,"workspaceId","ownerId",title,"dueAt",completed,"createdAt","leadId",source) VALUES (${input.id},${input.workspaceId},${input.ownerId},${input.title.slice(0, 300)},${input.dueAt},false,CURRENT_TIMESTAMP,${input.leadId},'sequence') ON CONFLICT (id) DO NOTHING`;
  }

  static async task(workspaceId: string, id: string): Promise<{ completed: boolean; dueAt: string | null } | null> {
    const rows = await prisma.$queryRaw<{ completed: boolean; dueAt: string | null }[]>`SELECT completed,"dueAt" FROM "Task" WHERE "workspaceId"=${workspaceId} AND id=${id}`;
    return rows[0] ? { completed: rows[0].completed, dueAt: rows[0].dueAt ? new Date(rows[0].dueAt).toISOString() : null } : null;
  }
}
