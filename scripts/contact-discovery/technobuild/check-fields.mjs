// Read-only: identity fields of the imported rows still equal what was imported; exhibitor LinkedIn updates scoped.
import fs from 'node:fs';
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
const prog = JSON.parse(fs.readFileSync('reports/contact-discovery/technobuild/progress.json', 'utf8'));
const want = new Map(Object.values(prog).flatMap((e) => e.contacts.map((c) => [c.rowId, c])));
const rows = await prisma.$queryRawUnsafe(`SELECT id, "fullName", "jobTitle", email, "personLinkedInUrl", mobile, "mobileStatus", "companyLinkedInUrl" FROM "ExhibitorContact" WHERE id = ANY($1::text[])`, [...want.keys()]);
const changed = rows.filter((r) => { const c = want.get(r.id); return r.fullName !== c.fullName || r.jobTitle !== c.jobTitle || (r.email ?? null) !== (c.email ?? null) || (r.personLinkedInUrl ?? null) !== (c.personLinkedInUrl ?? null); });
const li = await prisma.$queryRawUnsafe(`SELECT "eventSlug", count(*)::int n FROM "EventExhibitor" WHERE "companyLinkedInUrl" LIKE 'https://www.linkedin.com/company/%' AND "eventSlug" = '100-technobuild-yekaterinburg-2026-09-29' GROUP BY 1`);
console.log({ rows: rows.length, identityFieldsChanged: changed.length, mobileStatusCompany: rows.filter((r) => r.mobileStatus === 'COMPANY').length, nullMobile: rows.filter((r) => !r.mobile).length, technobuildExhibitorsWithCompanyLinkedIn: li });
await prisma.$disconnect();
