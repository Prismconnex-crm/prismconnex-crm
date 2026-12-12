import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';

export type Prospect = {
  email: string; fullName: string; companyName: string; jobTitle: string; country: string;
};
export type EventContactRow = {
  id: string; fullName: string; email: string; jobTitle: string | null; companyName: string | null;
  country: string | null; industry: string | null; standNumber: string | null; emailStatus: string | null;
};
export type CompanyContactRow = { id: string; fullName: string; email: string; jobTitle: string | null; companyName: string; location: string | null };

/** Statuses a provider uses for an address it knows is undeliverable. */
const BAD_EMAIL = ['invalid', 'bounced', 'undeliverable', 'do_not_mail', 'spamtrap'];

/**
 * Where sequence recipients come from beyond hand-picked CRM records: Find
 * Shows exhibitor contacts, saved companies' contacts and CSV files. All of
 * them become (or reuse) workspace leads, so replies, tasks, automations and
 * the lead timeline work the same way as for any other lead.
 */
export class SequenceProspectsRepository {
  /** Contacts of a Find Shows event's exhibitors that have a usable email. */
  static async eventContacts(eventSlug: string, filter: { jobTitle?: string; country?: string; industry?: string; ids?: string[] }, limit = 500): Promise<EventContactRow[]> {
    const like = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`).toLowerCase()}%`;
    const where = [
      Prisma.sql`x."eventSlug"=${eventSlug}`,
      Prisma.sql`c.email IS NOT NULL AND c.email<>''`,
      Prisma.sql`lower(coalesce(c."emailStatus",'')) NOT IN (${Prisma.join(BAD_EMAIL)})`,
    ];
    if (filter.jobTitle) where.push(Prisma.sql`lower(coalesce(c."jobTitle",'')) LIKE ${like(filter.jobTitle)}`);
    if (filter.country) where.push(Prisma.sql`lower(coalesce(c.country, x.country, '')) LIKE ${like(filter.country)}`);
    if (filter.industry) where.push(Prisma.sql`lower(coalesce(c.industry,'')) LIKE ${like(filter.industry)}`);
    if (filter.ids?.length) where.push(Prisma.sql`c.id IN (${Prisma.join(filter.ids)})`);
    return prisma.$queryRaw<EventContactRow[]>`
      SELECT c.id, c."fullName", c.email, c."jobTitle", coalesce(c."companyName", x."companyName") AS "companyName",
             coalesce(c.country, x.country) AS country, c.industry, x."standNumber", c."emailStatus"
      FROM "ExhibitorContact" c JOIN "EventExhibitor" x ON x.id=c."exhibitorId"
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY coalesce(c."companyName", x."companyName"), c."fullName" LIMIT ${limit}`;
  }

  /** Contacts with an email at companies this workspace saved from discovery. */
  static async companyContacts(workspaceId: string, filter: { q?: string; ids?: string[] }, limit = 500): Promise<CompanyContactRow[]> {
    const like = filter.q ? `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`).toLowerCase()}%` : null;
    const rows = await prisma.$queryRaw<CompanyContactRow[]>`
      SELECT c.id, c."fullName", c.email, c."jobTitle", coalesce(s.snapshot->>'name','') AS "companyName", c.location
      FROM "CompanyContact" c JOIN "SavedCompany" s ON s."companyId"=c."companyId" AND s."workspaceId"=${workspaceId}
      WHERE c.email IS NOT NULL AND c.email<>''
        ${like ? Prisma.sql`AND (lower(c."fullName") LIKE ${like} OR lower(c.email) LIKE ${like} OR lower(coalesce(s.snapshot->>'name','')) LIKE ${like} OR lower(coalesce(c."jobTitle",'')) LIKE ${like})` : Prisma.empty}
        ${filter.ids?.length ? Prisma.sql`AND c.id IN (${Prisma.join(filter.ids)})` : Prisma.empty}
      ORDER BY s.snapshot->>'name', c."fullName" LIMIT ${limit}`;
    return rows;
  }

  /**
   * Finds the workspace lead for each email, creating the missing ones owned
   * by `ownerId`. Matching is case-insensitive on email; existing leads are
   * never modified. Lead-created automations are deliberately not emitted here,
   * so an import for a sequence cannot start parallel outreach elsewhere.
   */
  static async ensureLeads(workspaceId: string, ownerId: string, source: 'IMPORT' | 'EVENT' | 'DISCOVERY', prospects: Prospect[]) {
    const unique = Array.from(new Map(prospects.map((p) => [p.email.trim().toLowerCase(), { ...p, email: p.email.trim().toLowerCase() }])).values());
    if (!unique.length) return { leadIds: [] as string[], created: 0 };
    return prisma.$transaction(async (tx) => {
      const existing = await tx.$queryRaw<{ id: string; email: string }[]>`SELECT DISTINCT ON (lower(email)) id, lower(email) AS email FROM "Lead" WHERE "workspaceId"=${workspaceId} AND lower(email) IN (${Prisma.join(unique.map((p) => p.email))}) ORDER BY lower(email), "createdAt"`;
      const byEmail = new Map(existing.map((r) => [r.email, r.id]));
      const missing = unique.filter((p) => !byEmail.has(p.email));
      if (missing.length) {
        await tx.lead.createMany({
          data: missing.map((p) => ({
            workspaceId, ownerId, source, status: 'NEW', email: p.email,
            fullName: p.fullName.slice(0, 160) || p.email.split('@')[0],
            companyName: p.companyName.slice(0, 160) || null, jobTitle: p.jobTitle.slice(0, 160) || null,
          })),
        });
        const created = await tx.$queryRaw<{ id: string; email: string }[]>`SELECT DISTINCT ON (lower(email)) id, lower(email) AS email FROM "Lead" WHERE "workspaceId"=${workspaceId} AND lower(email) IN (${Prisma.join(missing.map((p) => p.email))}) ORDER BY lower(email), "createdAt"`;
        for (const row of created) byEmail.set(row.email, row.id);
      }
      return { leadIds: unique.map((p) => byEmail.get(p.email)).filter((id): id is string => Boolean(id)), created: missing.length };
    }, { timeout: 30000 });
  }
}
