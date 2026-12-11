import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { TenantContext } from '@/lib/auth/tenant';
import { ConflictError, NotFoundError } from '@/lib/http/errors';
import type {
  AutomationEvent, AutomationExecutionDTO, AutomationGraph, AutomationRuleDTO, AutomationStats, AutomationVersionDTO,
  CausedBy, EngineLead, ExecutionLogDTO, ExecutionStatus, RuleInput, RuleStatus, TriggerType,
} from '@/models/automation';
import { EXECUTION_STATUSES } from '@/models/automation';
import type { StepRecord } from '@/lib/automation/interpreter';

/**
 * Raw parameterised SQL for the automation tables (migration
 * 20261211200000_automation_engine), so a stale generated client still works.
 * Every statement is scoped by workspace, directly or through a row that was.
 * Columns are TIMESTAMP without time zone holding UTC, hence NOW below.
 */
const NOW = Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')`;
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export type ActiveRule = AutomationRuleDTO & { publishedGraph: AutomationGraph };
export type ClaimedExecution = AutomationExecutionDTO & { leaseUntil: string };
export type EnqueueInput = {
  workspaceId: string; ruleId: string; version: number; eventKey: string; leadId: string;
  payload: AutomationExecutionDTO['payload'] & { occurredAt?: string }; depth: number; causedBy: CausedBy | null;
};
export type ScheduledJobRow = {
  id: string; workspaceId: string; kind: string; runAt: string; dedupeKey: string;
  payload: Record<string, unknown>; status: string; attempts: number; leaseUntil: string | null;
};

function notFound(): never { throw new NotFoundError('Automation not found'); }

export class AutomationRepository {
  // ─── Rules ──────────────────────────────────────────────────────────────

  static async list(workspaceId: string) {
    return json(await prisma.$queryRaw<AutomationRuleDTO[]>`SELECT * FROM "AutomationRule" WHERE "workspaceId"=${workspaceId} AND status <> 'deleted' ORDER BY "updatedAt" DESC, id`);
  }

  static async get(workspaceId: string, id: string) {
    const rows = await prisma.$queryRaw<AutomationRuleDTO[]>`SELECT * FROM "AutomationRule" WHERE "workspaceId"=${workspaceId} AND id=${id}`;
    return rows[0] ? json(rows[0]) : null;
  }

  static async create(workspaceId: string, userId: string, input: RuleInput, trigger: TriggerType) {
    const rows = await prisma.$queryRaw<AutomationRuleDTO[]>`
      INSERT INTO "AutomationRule" (id,"workspaceId",name,description,trigger,graph,reentry,"createdById")
      VALUES (${randomUUID()},${workspaceId},${input.name},${input.description ?? null},${trigger},
        ${JSON.stringify(input.graph)}::jsonb,${JSON.stringify(input.reentry)}::jsonb,${userId})
      RETURNING *`;
    return json(rows[0]);
  }

  /** Optimistic update: a stale revision is a conflict, never a silent overwrite. */
  static async update(workspaceId: string, id: string, input: RuleInput, trigger: TriggerType, expectedRevision: number) {
    const rows = await prisma.$queryRaw<AutomationRuleDTO[]>`
      UPDATE "AutomationRule" SET name=${input.name},description=${input.description ?? null},trigger=${trigger},
        graph=${JSON.stringify(input.graph)}::jsonb,reentry=${JSON.stringify(input.reentry)}::jsonb,
        revision=revision+1,"updatedAt"=${NOW}
      WHERE "workspaceId"=${workspaceId} AND id=${id} AND status <> 'deleted' AND revision=${expectedRevision}
      RETURNING *`;
    if (rows[0]) return json(rows[0]);
    return this.revisionFailure(workspaceId, id);
  }

  static async setStatus(workspaceId: string, id: string, status: Exclude<RuleStatus, 'deleted'>, expectedRevision?: number) {
    const rows = await prisma.$queryRaw<AutomationRuleDTO[]>`
      UPDATE "AutomationRule" SET status=${status},revision=revision+1,"updatedAt"=${NOW}
      WHERE "workspaceId"=${workspaceId} AND id=${id} AND status <> 'deleted'
        AND (${expectedRevision ?? null}::int IS NULL OR revision=${expectedRevision ?? null}::int)
      RETURNING *`;
    if (rows[0]) return json(rows[0]);
    return this.revisionFailure(workspaceId, id);
  }

  private static async revisionFailure(workspaceId: string, id: string): Promise<never> {
    const current = await prisma.$queryRaw<{ id: string; status: string }[]>`SELECT id,status FROM "AutomationRule" WHERE "workspaceId"=${workspaceId} AND id=${id}`;
    if (!current[0] || current[0].status === 'deleted') notFound();
    throw new ConflictError('This automation was changed by someone else. Reload it before saving again.');
  }

  /** Snapshots the working graph as the next version and makes it the one executions run. */
  static async publish(workspaceId: string, id: string, userId: string, expectedRevision: number): Promise<number> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ version: number }[]>`
        INSERT INTO "AutomationRuleVersion" ("ruleId",version,graph,"createdById")
        SELECT r.id, COALESCE((SELECT MAX(v.version) FROM "AutomationRuleVersion" v WHERE v."ruleId"=r.id),0)+1, r.graph, ${userId}
        FROM "AutomationRule" r
        WHERE r."workspaceId"=${workspaceId} AND r.id=${id} AND r.status <> 'deleted' AND r.revision=${expectedRevision}
        RETURNING version`;
      if (!rows[0]) return this.revisionFailure(workspaceId, id);
      await tx.$executeRaw`UPDATE "AutomationRule" SET "publishedVersion"=${rows[0].version},"publishedById"=${userId},
        status='active',revision=revision+1,"updatedAt"=${NOW} WHERE "workspaceId"=${workspaceId} AND id=${id}`;
      return rows[0].version;
    });
  }

  static async versions(workspaceId: string, id: string) {
    return json(await prisma.$queryRaw<AutomationVersionDTO[]>`
      SELECT v."ruleId",v.version,v.graph,v."createdById",v."createdAt" FROM "AutomationRuleVersion" v
      JOIN "AutomationRule" r ON r.id=v."ruleId" WHERE r."workspaceId"=${workspaceId} AND r.id=${id}
      ORDER BY v.version DESC LIMIT 50`);
  }

  static async version(workspaceId: string, ruleId: string, version: number) {
    const rows = await prisma.$queryRaw<AutomationVersionDTO[]>`
      SELECT v."ruleId",v.version,v.graph,v."createdById",v."createdAt" FROM "AutomationRuleVersion" v
      JOIN "AutomationRule" r ON r.id=v."ruleId" WHERE r."workspaceId"=${workspaceId} AND r.id=${ruleId} AND v.version=${version}`;
    return rows[0] ? json(rows[0]) : null;
  }

  /** Deleting keeps history and deduplication rows; open work is cancelled. */
  static async softDelete(workspaceId: string, id: string) {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      UPDATE "AutomationRule" SET status='deleted',revision=revision+1,"updatedAt"=${NOW}
      WHERE "workspaceId"=${workspaceId} AND id=${id} AND status <> 'deleted' RETURNING id`;
    if (!rows[0]) notFound();
    await prisma.$executeRaw`UPDATE "AutomationExecution" SET status='cancelled',error='Automation was deleted',"leaseUntil"=NULL,"updatedAt"=${NOW}
      WHERE "workspaceId"=${workspaceId} AND "ruleId"=${id} AND status IN ('pending','waiting','awaiting_approval','failed')`;
    await this.cancelJobsForRule(workspaceId, id);
  }

  static async activeRulesFor(workspaceId: string, trigger: TriggerType) {
    return json(await prisma.$queryRaw<ActiveRule[]>`
      SELECT r.*, v.graph AS "publishedGraph" FROM "AutomationRule" r
      JOIN "AutomationRuleVersion" v ON v."ruleId"=r.id AND v.version=r."publishedVersion"
      WHERE r."workspaceId"=${workspaceId} AND r.trigger=${trigger} AND r.status='active'`);
  }

  /** An active or paused rule owns its trigger, which suppresses the legacy default alert. */
  static async hasOwningRule(workspaceId: string, trigger: TriggerType) {
    const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM "AutomationRule"
      WHERE "workspaceId"=${workspaceId} AND trigger=${trigger} AND status IN ('active','paused')`;
    return (rows[0]?.n ?? 0) > 0;
  }

  /** Round-robin: picks the member after the stored cursor, atomically. */
  static async advanceRoundRobin(workspaceId: string, ruleId: string, memberIds: string[]): Promise<string | null> {
    if (!memberIds.length) return null;
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ meta: { rrCursor?: string } }[]>`SELECT meta FROM "AutomationRule" WHERE "workspaceId"=${workspaceId} AND id=${ruleId} FOR UPDATE`;
      if (!rows[0]) notFound();
      const at = memberIds.indexOf(rows[0].meta?.rrCursor ?? '');
      const next = memberIds[(at + 1) % memberIds.length];
      await tx.$executeRaw`UPDATE "AutomationRule" SET meta=jsonb_set(meta,'{rrCursor}',to_jsonb(${next}::text)) WHERE "workspaceId"=${workspaceId} AND id=${ruleId}`;
      return next;
    });
  }

  // ─── Executions ─────────────────────────────────────────────────────────

  /** One execution per rule and event key; only while the rule is active on that version. */
  static async enqueue(input: EnqueueInput): Promise<string | null> {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO "AutomationExecution" (id,"workspaceId","ruleId",version,"eventKey","leadId",payload,depth,"causedBy")
      SELECT ${randomUUID()},r."workspaceId",r.id,${input.version},${input.eventKey},${input.leadId},
        ${JSON.stringify(input.payload)}::jsonb,${input.depth},${input.causedBy ? JSON.stringify(input.causedBy) : null}::jsonb
      FROM "AutomationRule" r
      WHERE r.id=${input.ruleId} AND r."workspaceId"=${input.workspaceId} AND r.status='active' AND r."publishedVersion"=${input.version}
      ON CONFLICT ("workspaceId","ruleId","eventKey") DO NOTHING
      RETURNING id`;
    return rows[0]?.id ?? null;
  }

  /**
   * Claims one ready execution with a five-minute lease. Paused rules hold
   * their work; failed runs retry only while retryable and under 3 attempts;
   * a crashed worker's lease expiry counts as an attempt.
   */
  static async claim(): Promise<ClaimedExecution | null> {
    await prisma.$executeRaw`UPDATE "AutomationExecution" SET status='failed',retryable=false,
      error='Worker interrupted repeatedly; stopped to avoid repeating actions.',"leaseUntil"=NULL,"updatedAt"=${NOW}
      WHERE status='running' AND attempts >= 2 AND "leaseUntil" < ${NOW}`;
    const rows = await prisma.$queryRaw<ClaimedExecution[]>`
      WITH candidate AS (
        SELECT e.id FROM "AutomationExecution" e JOIN "AutomationRule" r ON r.id=e."ruleId" AND r."workspaceId"=e."workspaceId"
        WHERE r.status='active' AND (
          e.status='pending'
          OR (e.status='waiting' AND e."resumeAt" <= ${NOW})
          OR (e.status='failed' AND e.retryable AND e.attempts < 3 AND e."resumeAt" <= ${NOW})
          OR (e.status='running' AND e."leaseUntil" < ${NOW}))
        ORDER BY COALESCE(e."resumeAt", e."createdAt"), e.id
        FOR UPDATE OF e SKIP LOCKED LIMIT 1
      )
      UPDATE "AutomationExecution" a SET
        attempts = a.attempts + CASE WHEN a.status='running' THEN 1 ELSE 0 END,
        status='running', "leaseUntil"=${NOW} + INTERVAL '5 minutes', "updatedAt"=${NOW}
      FROM candidate WHERE a.id=candidate.id RETURNING a.*`;
    return rows[0] ? json(rows[0]) : null;
  }

  /** True when this worker owns the step: first claim, or a takeover of a failed try. */
  static async claimStep(executionId: string, nodeId: string, nodeType: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO "AutomationExecutionLog" (id,"executionId","nodeId","nodeType",status)
      VALUES (${randomUUID()},${executionId},${nodeId},${nodeType},'running')
      ON CONFLICT ("executionId","nodeId") DO UPDATE SET status='running',"updatedAt"=${NOW}
        WHERE "AutomationExecutionLog".status='failed'
      RETURNING id`;
    return rows.length > 0;
  }

  static async completedNodes(executionId: string): Promise<Set<string>> {
    const rows = await prisma.$queryRaw<{ nodeId: string }[]>`SELECT "nodeId" FROM "AutomationExecutionLog"
      WHERE "executionId"=${executionId} AND status IN ('succeeded','skipped')`;
    return new Set(rows.map((r) => r.nodeId));
  }

  static async logStep(executionId: string, step: StepRecord) {
    const detail = step.detail === undefined ? null : JSON.stringify(step.detail);
    await prisma.$executeRaw`
      INSERT INTO "AutomationExecutionLog" (id,"executionId","nodeId","nodeType",status,message,detail)
      VALUES (${randomUUID()},${executionId},${step.nodeId},${step.nodeType},${step.status},${step.message},${detail}::jsonb)
      ON CONFLICT ("executionId","nodeId") DO UPDATE SET status=EXCLUDED.status,message=EXCLUDED.message,
        detail=EXCLUDED.detail,"updatedAt"=${NOW}`;
  }

  /** Only the claim holder may finish; a lost lease means another worker took over. */
  static async finish(execution: Pick<ClaimedExecution, 'id' | 'workspaceId' | 'leaseUntil'>, patch: {
    status: ExecutionStatus; cursor: string | null; resumeAt?: Date | null; error?: string | null; retryable?: boolean;
  }): Promise<boolean> {
    const count = await prisma.$executeRaw`
      UPDATE "AutomationExecution" SET status=${patch.status},cursor=${patch.cursor},"resumeAt"=${patch.resumeAt ?? null},
        error=${patch.error ?? null},retryable=${patch.retryable ?? false},
        attempts=attempts + ${patch.status === 'failed' ? 1 : 0},"leaseUntil"=NULL,"updatedAt"=${NOW}
      WHERE id=${execution.id} AND "workspaceId"=${execution.workspaceId} AND status='running' AND "leaseUntil"=${new Date(execution.leaseUntil)}`;
    return count > 0;
  }

  static async decideApproval(workspaceId: string, executionId: string, nodeId: string, approve: boolean, user: { id: string; email: string }) {
    const approval = JSON.stringify([{ nodeId, by: user.id, at: new Date().toISOString() }]);
    const rows = approve
      ? await prisma.$queryRaw<{ id: string }[]>`UPDATE "AutomationExecution" SET status='pending',approvals=approvals || ${approval}::jsonb,"updatedAt"=${NOW}
          WHERE "workspaceId"=${workspaceId} AND id=${executionId} AND status='awaiting_approval' AND cursor=${nodeId} RETURNING id`
      : await prisma.$queryRaw<{ id: string }[]>`UPDATE "AutomationExecution" SET status='cancelled',error=${`Rejected by ${user.email}`},"updatedAt"=${NOW}
          WHERE "workspaceId"=${workspaceId} AND id=${executionId} AND status='awaiting_approval' AND cursor=${nodeId} RETURNING id`;
    if (!rows[0]) throw new ConflictError('This step is no longer waiting for approval.');
  }

  static approvedNodes(execution: { approvals?: unknown }): Set<string> {
    const list = Array.isArray(execution.approvals) ? (execution.approvals as { nodeId?: string }[]) : [];
    return new Set(list.map((a) => a.nodeId).filter((n): n is string => Boolean(n)));
  }

  static async retry(workspaceId: string, executionId: string) {
    const rows = await prisma.$queryRaw<{ id: string }[]>`UPDATE "AutomationExecution" SET status='pending',attempts=0,error=NULL,retryable=false,"resumeAt"=NULL,"updatedAt"=${NOW}
      WHERE "workspaceId"=${workspaceId} AND id=${executionId} AND status='failed' RETURNING id`;
    if (!rows[0]) throw new ConflictError('Only failed executions can be retried.');
  }

  static async getExecution(workspaceId: string, id: string) {
    const rows = await prisma.$queryRaw<AutomationExecutionDTO[]>`SELECT e.*, r.name AS "ruleName" FROM "AutomationExecution" e
      JOIN "AutomationRule" r ON r.id=e."ruleId" WHERE e."workspaceId"=${workspaceId} AND e.id=${id}`;
    return rows[0] ? json(rows[0]) : null;
  }

  static async history(workspaceId: string, filter: { ruleId?: string; status?: ExecutionStatus; limit?: number; before?: string }) {
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
    const rule = filter.ruleId ? Prisma.sql`AND e."ruleId"=${filter.ruleId}` : Prisma.empty;
    const status = filter.status ? Prisma.sql`AND e.status=${filter.status}` : Prisma.empty;
    const before = filter.before ? Prisma.sql`AND e."createdAt" < ${new Date(filter.before)}` : Prisma.empty;
    return json(await prisma.$queryRaw<AutomationExecutionDTO[]>`
      SELECT e.*, r.name AS "ruleName" FROM "AutomationExecution" e JOIN "AutomationRule" r ON r.id=e."ruleId"
      WHERE e."workspaceId"=${workspaceId} ${rule} ${status} ${before}
      ORDER BY e."createdAt" DESC, e.id DESC LIMIT ${limit}`);
  }

  static async logs(workspaceId: string, executionId: string) {
    return json(await prisma.$queryRaw<ExecutionLogDTO[]>`
      SELECT l.* FROM "AutomationExecutionLog" l JOIN "AutomationExecution" e ON e.id=l."executionId"
      WHERE e."workspaceId"=${workspaceId} AND l."executionId"=${executionId} ORDER BY l."createdAt", l.id`);
  }

  static async stats(workspaceId: string): Promise<{ stats: AutomationStats; lastSuccess: Map<string, string>; nextRuns: Map<string, string> }> {
    const counts = await prisma.$queryRaw<{ status: ExecutionStatus; n: number }[]>`
      SELECT status, COUNT(*)::int AS n FROM "AutomationExecution" WHERE "workspaceId"=${workspaceId} GROUP BY status`;
    const last = await prisma.$queryRaw<{ ruleId: string; at: Date }[]>`
      SELECT "ruleId", MAX("updatedAt") AS at FROM "AutomationExecution" WHERE "workspaceId"=${workspaceId} AND status='succeeded' GROUP BY "ruleId"`;
    const next = await prisma.$queryRaw<{ ruleId: string; at: Date }[]>`
      SELECT "ruleId", MIN(at) AS at FROM (
        SELECT payload->>'ruleId' AS "ruleId", "runAt" AS at FROM "ScheduledJob" WHERE "workspaceId"=${workspaceId} AND status='pending'
        UNION ALL
        SELECT "ruleId", "resumeAt" AS at FROM "AutomationExecution" WHERE "workspaceId"=${workspaceId} AND status IN ('waiting','failed') AND "resumeAt" IS NOT NULL AND (status='waiting' OR retryable)
      ) t WHERE "ruleId" IS NOT NULL GROUP BY "ruleId"`;
    const stats = Object.fromEntries(EXECUTION_STATUSES.map((s) => [s, 0])) as AutomationStats;
    for (const row of counts) stats[row.status] = row.n;
    const finished = stats.succeeded + stats.failed;
    stats.successRate = finished ? Math.round((stats.succeeded / finished) * 1000) / 10 : null;
    const iso = (d: Date | string) => new Date(d).toISOString();
    return {
      stats,
      lastSuccess: new Map(last.map((r) => [r.ruleId, iso(r.at)])),
      nextRuns: new Map(next.map((r) => [r.ruleId, iso(r.at)])),
    };
  }

  // ─── Leads & people ─────────────────────────────────────────────────────

  static async currentLead(workspaceId: string, leadId: string): Promise<EngineLead | null> {
    const lead = await prisma.lead.findFirst({
      where: { workspaceId, id: leadId },
      select: {
        id: true, workspaceId: true, fullName: true, email: true, phone: true, jobTitle: true, companyName: true,
        ownerId: true, status: true, source: true, score: true, nextFollowUpAt: true, updatedAt: true,
        owner: { select: { name: true, email: true } },
      },
    });
    if (!lead) return null;
    const { owner, ...rest } = lead;
    return json({ ...rest, country: null, ownerName: owner?.name ?? owner?.email ?? null }) as unknown as EngineLead;
  }

  static async leadsForSchedule(workspaceId: string, limit = 500): Promise<string[]> {
    const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Lead" WHERE "workspaceId"=${workspaceId}
      ORDER BY "updatedAt", id LIMIT ${Math.min(limit, 500)}`;
    return rows.map((r) => r.id);
  }

  /**
   * Leads whose follow-up is due in a workspace with an active follow-up rule
   * that has not handled this due date (or ever, for `once` rules), so handled
   * reminders never starve newer ones.
   */
  static async dueFollowUps(limit = 100): Promise<{ workspaceId: string; leadId: string; dueAt: string }[]> {
    const rows = await prisma.$queryRaw<{ workspaceId: string; leadId: string; dueAt: Date }[]>`
      SELECT DISTINCT l."workspaceId", l.id AS "leadId", l."nextFollowUpAt" AS "dueAt"
      FROM "Lead" l JOIN "AutomationRule" r ON r."workspaceId"=l."workspaceId" AND r.trigger='lead.follow_up_due' AND r.status='active'
      WHERE l."ownerId" IS NOT NULL AND l.status NOT IN ('CONVERTED','LOST') AND l."nextFollowUpAt" <= ${NOW}
        AND NOT EXISTS (SELECT 1 FROM "AutomationExecution" e WHERE e."ruleId"=r.id AND e."leadId"=l.id
          AND (r.reentry->>'mode'='once' OR e.payload->>'occurredAt' = to_char(l."nextFollowUpAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      ORDER BY l."nextFollowUpAt", l.id LIMIT ${limit}`;
    return rows.map((r) => ({ workspaceId: r.workspaceId, leadId: r.leadId, dueAt: new Date(r.dueAt).toISOString() }));
  }

  static async publisherTenant(workspaceId: string, userId: string | null): Promise<TenantContext | null> {
    if (!userId) return null;
    const membership = await prisma.membership.findFirst({ where: { workspaceId, userId }, include: { user: { select: { email: true } } } });
    return membership ? { workspaceId, userId, email: membership.user.email, role: membership.role } as TenantContext : null;
  }

  static async member(workspaceId: string, userId: string) {
    const membership = await prisma.membership.findFirst({ where: { workspaceId, userId }, include: { user: { select: { email: true, name: true } } } });
    return membership ? { userId, email: membership.user.email, name: membership.user.name, role: membership.role } : null;
  }

  /** SALES_REP and ADMIN members, ordered by id, for round-robin assignment. */
  static async assignableMembers(workspaceId: string): Promise<string[]> {
    const rows = await prisma.$queryRaw<{ userId: string }[]>`SELECT "userId" FROM "Membership"
      WHERE "workspaceId"=${workspaceId} AND role IN ('SALES_REP','ADMIN') ORDER BY "userId"`;
    return rows.map((r) => r.userId);
  }

  // ─── Scheduled jobs ─────────────────────────────────────────────────────

  static async upsertJob(workspaceId: string, kind: string, dedupeKey: string, runAt: Date, payload: Record<string, unknown>) {
    await prisma.$executeRaw`INSERT INTO "ScheduledJob" (id,"workspaceId",kind,"runAt","dedupeKey",payload)
      VALUES (${randomUUID()},${workspaceId},${kind},${runAt},${dedupeKey},${JSON.stringify(payload)}::jsonb)
      ON CONFLICT ("dedupeKey") DO NOTHING`;
  }

  static async claimJob(): Promise<ScheduledJobRow | null> {
    const rows = await prisma.$queryRaw<ScheduledJobRow[]>`
      WITH candidate AS (
        SELECT id FROM "ScheduledJob"
        WHERE attempts < 3 AND ((status='pending' AND "runAt" <= ${NOW}) OR (status='running' AND "leaseUntil" < ${NOW}))
        ORDER BY "runAt", id FOR UPDATE SKIP LOCKED LIMIT 1
      )
      UPDATE "ScheduledJob" j SET status='running',attempts=j.attempts+1,"leaseUntil"=${NOW} + INTERVAL '5 minutes',"updatedAt"=${NOW}
      FROM candidate WHERE j.id=candidate.id RETURNING j.*`;
    return rows[0] ? json(rows[0]) : null;
  }

  static async finishJob(id: string, status: 'succeeded' | 'failed' | 'pending' | 'cancelled', error?: string) {
    await prisma.$executeRaw`UPDATE "ScheduledJob" SET status=${status},"lastError"=${error ?? null},"leaseUntil"=NULL,"updatedAt"=${NOW} WHERE id=${id}`;
  }

  static async cancelJobsForRule(workspaceId: string, ruleId: string) {
    await prisma.$executeRaw`UPDATE "ScheduledJob" SET status='cancelled',"updatedAt"=${NOW}
      WHERE "workspaceId"=${workspaceId} AND status='pending' AND payload->>'ruleId'=${ruleId}`;
  }
}

export type { AutomationEvent };
