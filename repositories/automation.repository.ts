import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db/prisma';
import { ConflictError, NotFoundError } from '@/lib/http/errors';
import type { AutomationInput, AutomationLead, AutomationRule, AutomationRun, AutomationTrigger } from '@/models/automation';

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export class AutomationRepository {
  static async list(workspaceId: string) {
    return json(await prisma.$queryRaw<AutomationRule[]>`SELECT * FROM "AutomationRule" WHERE "workspaceId"=${workspaceId} AND status <> 'deleted' ORDER BY "createdAt",id`);
  }
  static async get(workspaceId: string, id: string) {
    const rows = await prisma.$queryRaw<AutomationRule[]>`SELECT * FROM "AutomationRule" WHERE "workspaceId"=${workspaceId} AND id=${id}`;
    return rows[0] ? json(rows[0]) : null;
  }
  static async byTrigger(workspaceId: string, trigger: AutomationTrigger) {
    const rows = await prisma.$queryRaw<AutomationRule[]>`SELECT * FROM "AutomationRule" WHERE "workspaceId"=${workspaceId} AND trigger=${trigger} AND status <> 'deleted'`;
    return rows[0] ? json(rows[0]) : null;
  }
  static async save(workspaceId: string, input: AutomationInput, id?: string, expectedRevision?: number) {
    const conditions = JSON.stringify(input.conditions);
    if (id) {
      const rows = await prisma.$queryRaw<AutomationRule[]>`UPDATE "AutomationRule" SET name=${input.name},status=${input.status},conditions=${conditions}::jsonb,revision=revision+1,"updatedAt"=CURRENT_TIMESTAMP WHERE id=${id} AND "workspaceId"=${workspaceId} AND trigger=${input.trigger} AND status <> 'deleted' AND revision=${expectedRevision ?? 0} RETURNING *`;
      if (!rows[0]) {
        const current = await this.get(workspaceId, id);
        if (!current || current.status === 'deleted' || current.trigger !== input.trigger) throw new NotFoundError('Automation not found. Its trigger cannot be changed.');
        throw new ConflictError('This automation was changed by another administrator. Refresh and reopen it before saving.');
      }
      return json(rows[0]);
    }
    const rows = await prisma.$queryRaw<AutomationRule[]>`INSERT INTO "AutomationRule" (id,"workspaceId",name,trigger,status,conditions) VALUES (${randomUUID()},${workspaceId},${input.name},${input.trigger},${input.status},${conditions}::jsonb) ON CONFLICT ("workspaceId",trigger) DO UPDATE SET name=EXCLUDED.name,status=EXCLUDED.status,conditions=EXCLUDED.conditions,revision="AutomationRule".revision+1,"updatedAt"=CURRENT_TIMESTAMP WHERE "AutomationRule".status='deleted' RETURNING *`;
    if (!rows[0]) throw new ConflictError('A rule for this trigger already exists. Edit that rule to avoid duplicate alerts.');
    return json(rows[0]);
  }
  static async remove(workspaceId: string, id: string) {
    const count = await prisma.$executeRaw`UPDATE "AutomationRule" SET status='deleted',revision=revision+1,"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${workspaceId} AND id=${id} AND status <> 'deleted'`;
    if (!count) throw new NotFoundError('Automation not found');
  }
  static async history(workspaceId: string) {
    return json(await prisma.$queryRaw<AutomationRun[]>`SELECT * FROM "AutomationRun" WHERE "workspaceId"=${workspaceId} ORDER BY "createdAt" DESC,id DESC LIMIT 100`);
  }
  static async stats(workspaceId: string) {
    const rows = await prisma.$queryRaw<{ succeeded: number; failed: number; pending: number }[]>`SELECT COUNT(*) FILTER (WHERE status='succeeded')::int AS succeeded,COUNT(*) FILTER (WHERE status='failed')::int AS failed,COUNT(*) FILTER (WHERE status IN ('pending','running'))::int AS pending FROM "AutomationRun" WHERE "workspaceId"=${workspaceId}`;
    return rows[0];
  }
  static async enqueue(rule: AutomationRule, lead: AutomationLead, key: string) {
    // Select the current active revision atomically; a pause between lookup and enqueue wins.
    const rows = await prisma.$queryRaw<{ id: string }[]>`INSERT INTO "AutomationRun" (id,"workspaceId","ruleId","ruleName","ruleRevision","eventKey","leadId",lead) SELECT ${randomUUID()},"workspaceId",id,name,revision,${key},${lead.id},${JSON.stringify(lead)}::jsonb FROM "AutomationRule" WHERE id=${rule.id} AND "workspaceId"=${lead.workspaceId} AND status='active' AND revision=${rule.revision} ON CONFLICT ("workspaceId","eventKey") DO UPDATE SET status='pending',attempts=0,result=NULL,"leaseUntil"=NULL,"ruleRevision"=EXCLUDED."ruleRevision","ruleName"=EXCLUDED."ruleName",lead=EXCLUDED.lead,"updatedAt"=CURRENT_TIMESTAMP WHERE "AutomationRun".status='skipped' AND "AutomationRun".result IN ('Rule was paused, edited, or deleted.','Lead no longer matches this event.') RETURNING id`;
    return rows[0]?.id ?? null;
  }
  static async currentLead(workspaceId: string, id: string): Promise<AutomationLead | null> {
    return json(await prisma.lead.findFirst({ where: { workspaceId, id }, select: { id: true, workspaceId: true, fullName: true, ownerId: true, status: true, source: true, nextFollowUpAt: true, updatedAt: true } })) as AutomationLead | null;
  }
  static async dueCandidates() {
    // Exclude handled dates before LIMIT so old reminders cannot starve newer ones.
    return json(await prisma.$queryRaw<{ rule: AutomationRule; lead: AutomationLead }[]>`
      SELECT row_to_json(r) AS rule,
        json_build_object('id',l.id,'workspaceId',l."workspaceId",'fullName',l."fullName",'ownerId',l."ownerId",'status',l.status,'source',l.source,
          'nextFollowUpAt',to_char(l."nextFollowUpAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'updatedAt',to_char(l."updatedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS lead
      FROM "AutomationRule" r JOIN "Lead" l ON l."workspaceId"=r."workspaceId"
      WHERE r.status='active' AND r.trigger='lead.follow_up_due'
        AND l."ownerId" IS NOT NULL AND l.status NOT IN ('CONVERTED','LOST') AND l."nextFollowUpAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        AND (r.conditions->>'status' IS NULL OR r.conditions->>'status'=l.status)
        AND (r.conditions->>'source' IS NULL OR r.conditions->>'source'=l.source)
        AND NOT EXISTS (SELECT 1 FROM "AutomationRun" a WHERE a."workspaceId"=l."workspaceId" AND a."eventKey"='lead:'||l.id||':follow-up:'||l."ownerId"||':'||to_char(l."nextFollowUpAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AND NOT (a.status='skipped' AND a.result IN ('Rule was paused, edited, or deleted.','Lead no longer matches this event.')))
      ORDER BY l."nextFollowUpAt",l.id LIMIT 100`);
  }
  static async claim() {
    // Recover a crashed final attempt without leaving history marked running forever.
    await prisma.$executeRaw`UPDATE "AutomationRun" SET status='failed',result='Worker interrupted after the final attempt.',"updatedAt"=CURRENT_TIMESTAMP WHERE status='running' AND attempts >= 3 AND "leaseUntil" < CURRENT_TIMESTAMP`;
    const rows = await prisma.$queryRaw<AutomationRun[]>`WITH candidate AS (
      SELECT id FROM "AutomationRun" WHERE attempts < 3 AND
        (status='pending' OR (status='failed' AND "updatedAt" < CURRENT_TIMESTAMP - INTERVAL '1 minute') OR (status='running' AND "leaseUntil" < CURRENT_TIMESTAMP))
      ORDER BY "updatedAt",id FOR UPDATE SKIP LOCKED LIMIT 1
    ) UPDATE "AutomationRun" a SET status='running',attempts=attempts+1,"leaseUntil"=CURRENT_TIMESTAMP+INTERVAL '5 minutes',"updatedAt"=CURRENT_TIMESTAMP FROM candidate WHERE a.id=candidate.id RETURNING a.*`;
    return rows[0] ? json(rows[0]) : null;
  }
  static async finish(run: AutomationRun, status: 'succeeded' | 'skipped' | 'failed', result: string) {
    await prisma.$executeRaw`UPDATE "AutomationRun" SET status=${status},result=${result},"leaseUntil"=NULL,"updatedAt"=CURRENT_TIMESTAMP WHERE id=${run.id} AND "workspaceId"=${run.workspaceId} AND status='running' AND attempts=${run.attempts}`;
  }
}
