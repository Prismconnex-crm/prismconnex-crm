import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { TenantContext } from '@/lib/auth/tenant';
import { BadRequestError, ConflictError, NotFoundError } from '@/lib/http/errors';
import type {
  RecipientSnapshot,
  SequenceConfig,
  SequenceDetail,
  SequenceDraft,
  SequenceRecipient,
  SequenceRecord,
} from '@/models/sequence';
import {
  deduplicateRecipients,
  nextSendTime,
  utcDatabaseTimestamp,
} from '@/lib/sequences/workflow';
import { z } from 'zod';
import { SequenceGraphRepository } from '@/repositories/sequence-graph.repository';

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export type SequenceClaim = {
  sequence: SequenceRecord;
  recipient: SequenceRecipient;
  attemptId: string;
  tries: number;
};

/** New columns use parameterized SQL so deployment can migrate before client regeneration. */
export class SequenceRepository {
  static async list(workspaceId: string) {
    return json(
      await prisma.$queryRaw<
        SequenceRecord[]
      >`SELECT * FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND "config" IS NOT NULL AND "status" <> 'deleted' ORDER BY "updatedAt" DESC LIMIT 100`
    );
  }
  static async get(workspaceId: string, id: string) {
    const rows = await prisma.$queryRaw<
      SequenceRecord[]
    >`SELECT * FROM "Sequence" WHERE "workspaceId"=${workspaceId} AND "id"=${id} AND "config" IS NOT NULL AND "status" <> 'deleted'`;
    if (!rows[0]) throw new NotFoundError('Sequence not found');
    return json(rows[0]);
  }
  static async detail(workspaceId: string, id: string): Promise<SequenceDetail> {
    const sequence = await this.get(workspaceId, id);
    const recipients = await prisma.$queryRaw<
      SequenceRecipient[]
    >`SELECT * FROM "SequenceRecipient" WHERE "workspaceId"=${workspaceId} AND "sequenceId"=${id} ORDER BY "startedAt", "id"`;
    const activity = await prisma.$queryRaw<
      SequenceDetail['activity']
    >`SELECT a.*, r."data"->>'email' AS email FROM "SequenceAttempt" a JOIN "SequenceRecipient" r ON r.id=a."recipientId" WHERE r."workspaceId"=${workspaceId} AND r."sequenceId"=${id} ORDER BY a."updatedAt" DESC LIMIT 200`;
    return json({ sequence, recipients, activity });
  }
  static async remove(tenant: TenantContext, id: string) {
    // Keep delivery history for uncertain/in-flight sends. Workers require active
    // status both when claiming and immediately before calling the mail provider.
    const count = await prisma.$executeRaw`UPDATE "Sequence" SET "status"='deleted',"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${id} AND "workspaceId"=${tenant.workspaceId} AND "config"->>'ownerId'=${tenant.userId} AND "status" <> 'deleted'`;
    if (!count) throw new NotFoundError('Sequence not found');
  }
  static async candidates(workspaceId: string, search: string) {
    const where = {
      workspaceId,
      email: { not: null },
      ...(search
        ? {
            OR: [
              { email: { contains: search, mode: 'insensitive' as const } },
              { fullName: { contains: search, mode: 'insensitive' as const } },
              { companyName: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [leads, contacts] = await Promise.all([
      prisma.lead.findMany({
        where,
        take: 50,
        orderBy: { createdAt: 'desc' },
        select: { id: true, email: true, fullName: true, companyName: true },
      }),
      prisma.contact.findMany({
        where: {
          workspaceId,
          email: { not: null },
          ...(search
            ? {
                OR: [
                  { email: { contains: search, mode: 'insensitive' as const } },
                  { firstName: { contains: search, mode: 'insensitive' as const } },
                  { lastName: { contains: search, mode: 'insensitive' as const } },
                ],
              }
            : {}),
        },
        take: 50,
        orderBy: { createdAt: 'desc' },
        select: { id: true, email: true, firstName: true, company: { select: { name: true } } },
      }),
    ]);
    return [
      ...leads.map((r) => ({
        kind: 'lead' as const,
        sourceId: r.id,
        email: r.email!,
        firstName: r.fullName?.trim().split(/\s+/)[0] || '',
        companyName: r.companyName || '',
      })),
      ...contacts.map((r) => ({
        kind: 'contact' as const,
        sourceId: r.id,
        email: r.email!,
        firstName: r.firstName,
        companyName: r.company?.name || '',
      })),
    ];
  }
  /** With dropUnavailable, missing records and invalid emails are skipped instead of rejected. */
  static async resolveRecipients(
    workspaceId: string,
    refs: SequenceDraft['recipients'],
    { dropUnavailable = false } = {}
  ) {
    const leadIds = Array.from(new Set(refs.filter((r) => r.kind === 'lead').map((r) => r.id))),
      contactIds = Array.from(new Set(refs.filter((r) => r.kind === 'contact').map((r) => r.id)));
    const [leads, contacts] = await Promise.all([
      prisma.lead.findMany({
        where: { workspaceId, id: { in: leadIds } },
        select: { id: true, email: true, fullName: true, companyName: true },
      }),
      prisma.contact.findMany({
        where: { workspaceId, id: { in: contactIds } },
        select: { id: true, email: true, firstName: true, company: { select: { name: true } } },
      }),
    ]);
    if (
      !dropUnavailable &&
      (leads.length !== leadIds.length || contacts.length !== contactIds.length)
    )
      throw new BadRequestError('Some recipients are missing or do not belong to this workspace');
    const all = [
      ...leads.map((r) => ({
        kind: 'lead' as const,
        sourceId: r.id,
        email: r.email || '',
        firstName: r.fullName?.trim().split(/\s+/)[0] || '',
        companyName: r.companyName || '',
      })),
      ...contacts.map((r) => ({
        kind: 'contact' as const,
        sourceId: r.id,
        email: r.email || '',
        firstName: r.firstName,
        companyName: r.company?.name || '',
      })),
    ];
    const validEmail = (email: string) =>
      z
        .string()
        .email()
        .max(254)
        .regex(/^[^\s"\\]+$/)
        .safeParse(email).success;
    const recipients = dropUnavailable ? all.filter((r) => validEmail(r.email)) : all;
    if (recipients.some((r) => !validEmail(r.email)))
      throw new BadRequestError('Every selected recipient needs a valid email address');
    return deduplicateRecipients(recipients);
  }
  static async save(tenant: TenantContext, config: SequenceConfig, id?: string) {
    if (id) {
      const count =
        await prisma.$executeRaw`UPDATE "Sequence" SET "name"=${config.name}, "config"=${JSON.stringify(config)}::jsonb,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${id} AND "workspaceId"=${tenant.workspaceId} AND "status"='draft' AND "config"->>'ownerId'=${tenant.userId}`;
      if (!count) throw new ConflictError('Only your drafts can be edited. Refresh the sequence.');
    } else {
      id = randomUUID();
      await prisma.$executeRaw`INSERT INTO "Sequence" ("id","workspaceId","name","status","config","createdAt","updatedAt") VALUES (${id},${tenant.workspaceId},${config.name},'draft',${JSON.stringify(config)}::jsonb,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`;
    }
    return this.get(tenant.workspaceId, id);
  }
  static async launch(
    tenant: TenantContext,
    sequence: SequenceRecord,
    config: SequenceConfig,
    recipients: RecipientSnapshot[]
  ) {
    const now = new Date();
    await prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<
          { config: SequenceConfig }[]
        >`SELECT "config" FROM "Sequence" WHERE "id"=${sequence.id} AND "workspaceId"=${tenant.workspaceId} AND "status"='draft' AND "config"->>'ownerId'=${tenant.userId} FOR UPDATE`;
        if (!rows.length || JSON.stringify(rows[0].config) !== JSON.stringify(sequence.config))
          throw new ConflictError('Draft changed. Refresh before launching.');
        const suppressed = await tx.$queryRaw<
          { email: string }[]
        >`SELECT "email" FROM "SequenceSuppression" WHERE "workspaceId"=${tenant.workspaceId}`;
        const block = new Set(suppressed.map((r) => r.email));
        if (recipients.some((r) => block.has(r.email)))
          throw new BadRequestError('Remove suppressed recipients before launching');
        if (recipients.some((r) => r.email === config.senderEmail?.toLowerCase()))
          throw new BadRequestError('Remove your sending address from recipients');
        const due = nextSendTime(
          new Date(now.getTime() + config.steps[0].waitDays * 86400000),
          config
        );
        // One insert keeps a 500-recipient launch within the transaction deadline.
        await tx.$executeRaw(
          Prisma.sql`INSERT INTO "SequenceRecipient" ("id","sequenceId","workspaceId","data","nextAt","startedAt") VALUES ${Prisma.join(recipients.map((recipient) => Prisma.sql`(${randomUUID()},${sequence.id},${tenant.workspaceId},${JSON.stringify(recipient)}::jsonb,${due},${now})`))}`
        );
        await tx.$executeRaw`UPDATE "Sequence" SET "status"='active',"config"=${JSON.stringify({ ...config, launchedAt: now.toISOString() })}::jsonb,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${sequence.id} AND "workspaceId"=${tenant.workspaceId}`;
      },
      { timeout: 15000 }
    );
  }
  static async transition(tenant: TenantContext, id: string, from: string, to: string) {
    const count =
      await prisma.$executeRaw`UPDATE "Sequence" SET "status"=${to},"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${id} AND "workspaceId"=${tenant.workspaceId} AND "config"->>'ownerId'=${tenant.userId} AND "status"=${from}`;
    if (!count) throw new ConflictError('Sequence status changed. Refresh and try again.');
    if (to === 'active') await this.reconcile(tenant.workspaceId);
  }
  static async reconcile(workspaceId: string) {
    await prisma.$executeRaw`UPDATE "Sequence" s SET status='completed',"updatedAt"=CURRENT_TIMESTAMP WHERE s."workspaceId"=${workspaceId} AND s.status='active' AND s.config IS NOT NULL AND s.config->>'mode' IS DISTINCT FROM 'graph' AND NOT EXISTS (SELECT 1 FROM "SequenceRecipient" r WHERE r."sequenceId"=s.id AND r.status IN ('active','processing','review'))`;
  }
  static async stop(
    tenant: TenantContext,
    sequenceId: string,
    recipientId: string,
    suppress: boolean
  ) {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        SequenceRecipient[]
      >`SELECT * FROM "SequenceRecipient" WHERE "id"=${recipientId} AND "workspaceId"=${tenant.workspaceId} AND "sequenceId"=${sequenceId} FOR UPDATE`;
      if (!rows[0]) throw new NotFoundError('Recipient not found');
      if (suppress) {
        await tx.$executeRaw`INSERT INTO "SequenceSuppression" ("workspaceId","email") VALUES (${tenant.workspaceId},${rows[0].data.email}) ON CONFLICT DO NOTHING`;
        await tx.$executeRaw`UPDATE "SequenceRecipient" SET "status"='stopped',"note"='Suppressed across workspace sequences',"updatedAt"=CURRENT_TIMESTAMP WHERE "workspaceId"=${tenant.workspaceId} AND "data"->>'email'=${rows[0].data.email} AND "status" IN ('active','processing','review')`;
      } else
        await tx.$executeRaw`UPDATE "SequenceRecipient" SET "status"='stopped',"note"='Stopped by sequence owner',"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${recipientId} AND "workspaceId"=${tenant.workspaceId}`;
      await tx.$executeRaw`UPDATE "Sequence" s SET status='completed',"updatedAt"=CURRENT_TIMESTAMP WHERE s."workspaceId"=${tenant.workspaceId} AND s.status IN ('active','paused') AND s.config IS NOT NULL AND s.config->>'mode' IS DISTINCT FROM 'graph' AND NOT EXISTS (SELECT 1 FROM "SequenceRecipient" r WHERE r."sequenceId"=s.id AND r.status IN ('active','processing','review'))`;
    });
  }
  static async ownerTenant(sequence: SequenceRecord): Promise<TenantContext | null> {
    const membership = await prisma.membership.findFirst({
      where: { workspaceId: sequence.workspaceId, userId: sequence.config.ownerId },
      include: { user: { select: { email: true } } },
    });
    return membership
      ? {
          workspaceId: sequence.workspaceId,
          userId: sequence.config.ownerId,
          email: membership.user.email,
          role: membership.role,
        }
      : null;
  }
  static async claim(): Promise<SequenceClaim | null> {
    return prisma.$transaction(
      async (tx) => {
        // Serializes short reservations across workers, not network requests.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(1936024945)::text`;
        await tx.$executeRaw`UPDATE "SequenceRecipient" r SET "status"='review',"note"='Worker interrupted. Check Sent mail before taking further action.',"updatedAt"=CURRENT_TIMESTAMP WHERE r."status"='processing' AND r."updatedAt"<CURRENT_TIMESTAMP-INTERVAL '5 minutes' AND NOT EXISTS (SELECT 1 FROM "Sequence" s WHERE s.id=r."sequenceId" AND s.config->>'mode'='graph')`;
        // Reconcile on every tick, including idle ticks. Concurrent final sends may
        // each have seen the other's uncommitted processing state when finishing.
        await tx.$executeRaw`UPDATE "Sequence" s SET status='completed',"updatedAt"=CURRENT_TIMESTAMP WHERE s.status IN ('active','paused') AND s.config IS NOT NULL AND s.config->>'mode' IS DISTINCT FROM 'graph' AND NOT EXISTS (SELECT 1 FROM "SequenceRecipient" r WHERE r."sequenceId"=s.id AND r.status IN ('active','processing','review'))`;
        for (let scanned = 0; scanned < 20; scanned++) {
          const rows = await tx.$queryRaw<
            { recipient: SequenceRecipient; sequence: SequenceRecord }[]
          >`SELECT row_to_json(r) AS recipient,row_to_json(s) AS sequence FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId" AND s."workspaceId"=r."workspaceId" WHERE r.status='active' AND s.status='active' AND s.config->>'mode' IS DISTINCT FROM 'graph' AND r."nextAt"<=CURRENT_TIMESTAMP ORDER BY r."nextAt" LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
          if (!rows[0]) return null;
          const { sequence, recipient } = json(rows[0]);
          recipient.startedAt = utcDatabaseTimestamp(recipient.startedAt);
          recipient.nextAt = utcDatabaseTimestamp(recipient.nextAt);
          recipient.updatedAt = utcDatabaseTimestamp(recipient.updatedAt);
          const due = nextSendTime(new Date(), sequence.config);
          if (due.getTime() > Date.now() + 1000) {
            await tx.$executeRaw`UPDATE "SequenceRecipient" SET "nextAt"=${due} WHERE "sequenceId"=${sequence.id} AND status='active' AND "nextAt"<=CURRENT_TIMESTAMP`;
            continue;
          }
          const count = await tx.$queryRaw<
            { count: number }[]
          >`SELECT count(*)::int AS count FROM "SequenceAttempt" a JOIN "SequenceRecipient" r ON r.id=a."recipientId" JOIN "Sequence" s ON s.id=r."sequenceId" WHERE s."workspaceId"=${sequence.workspaceId} AND s."config"->>'ownerId'=${sequence.config.ownerId} AND s."config"->>'provider'=${sequence.config.provider} AND a."updatedAt">CURRENT_TIMESTAMP-INTERVAL '24 hours' AND a.status IN ('checking','sending','accepted','review')`;
          // Graph-sequence sends share the mailbox limit; separate connection so a
          // missing table (migration not yet applied) cannot abort this transaction.
          const graphSent = await SequenceGraphRepository.graphSentToday(sequence.workspaceId, sequence.config.ownerId, sequence.config.provider).catch(() => 0);
          if (count[0].count + graphSent >= sequence.config.dailyLimit) {
            await tx.$executeRaw`UPDATE "SequenceRecipient" SET "nextAt"=CURRENT_TIMESTAMP+INTERVAL '1 hour',"note"='Daily sender limit reached' WHERE "sequenceId"=${sequence.id} AND status='active' AND "nextAt"<=CURRENT_TIMESTAMP`;
            continue;
          }
          const attempts = await tx.$queryRaw<
            { id: string; tries: number }[]
          >`INSERT INTO "SequenceAttempt" (id,"recipientId","stepIndex",status) VALUES (${randomUUID()},${recipient.id},${recipient.stepIndex},'checking') ON CONFLICT ("recipientId","stepIndex") DO UPDATE SET status='checking',tries="SequenceAttempt".tries+1,"updatedAt"=CURRENT_TIMESTAMP WHERE "SequenceAttempt".status='retry' AND "SequenceAttempt".tries<3 RETURNING id,tries`;
          if (!attempts[0]) {
            await tx.$executeRaw`UPDATE "SequenceRecipient" SET status='review',note='Attempt requires review' WHERE id=${recipient.id}`;
            continue;
          }
          await tx.$executeRaw`UPDATE "SequenceRecipient" SET status='processing',"updatedAt"=CURRENT_TIMESTAMP WHERE id=${recipient.id}`;
          return { sequence, recipient, attemptId: attempts[0].id, tries: attempts[0].tries };
        }
        return null;
      },
      { timeout: 20000 }
    );
  }
  static async markSending(claim: SequenceClaim) {
    const count =
      await prisma.$executeRaw`UPDATE "SequenceAttempt" a SET status='sending',"updatedAt"=CURRENT_TIMESTAMP FROM "SequenceRecipient" r JOIN "Sequence" s ON s.id=r."sequenceId" WHERE a.id=${claim.attemptId} AND a.status='checking' AND r.id=a."recipientId" AND r.status='processing' AND s.status='active' AND NOT EXISTS (SELECT 1 FROM "SequenceSuppression" b WHERE b."workspaceId"=r."workspaceId" AND b.email=r.data->>'email')`;
    return count === 1;
  }
  static async finish(
    claim: SequenceClaim,
    outcome: 'accepted' | 'replied' | 'retry' | 'review',
    note: string
  ) {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "SequenceAttempt" SET status=${outcome},note=${note},"updatedAt"=CURRENT_TIMESTAMP WHERE id=${claim.attemptId} AND status IN ('checking','sending')`;
      const nextIndex = claim.recipient.stepIndex + (outcome === 'accepted' ? 1 : 0);
      const status =
        outcome === 'accepted'
          ? nextIndex >= claim.sequence.config.steps.length
            ? 'completed'
            : 'active'
          : outcome === 'retry'
            ? 'active'
            : outcome;
      const delay =
        outcome === 'accepted'
          ? (claim.sequence.config.steps[nextIndex]?.waitDays ?? 0) * 86400000
          : 15 * 60000;
      const due = nextSendTime(new Date(Date.now() + delay), claim.sequence.config);
      await tx.$executeRaw`UPDATE "SequenceRecipient" SET status=${status},"stepIndex"=${nextIndex},"nextAt"=${due},note=${note},"updatedAt"=CURRENT_TIMESTAMP WHERE id=${claim.recipient.id} AND status='processing'`;
      await tx.$executeRaw`UPDATE "Sequence" s SET status='completed',"updatedAt"=CURRENT_TIMESTAMP WHERE s.id=${claim.sequence.id} AND s.status='active' AND NOT EXISTS (SELECT 1 FROM "SequenceRecipient" r WHERE r."sequenceId"=s.id AND r.status IN ('active','processing','review'))`;
    });
  }
}
