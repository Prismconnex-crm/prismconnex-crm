// Read-only: the 100+ TECHNOBUILD exhibitors with their companies and People-tab contacts.
import fs from 'node:fs';
import { PrismaClient } from '@prisma/client';
const SLUG = '100-technobuild-yekaterinburg-2026-09-29';
const prisma = new PrismaClient();
const events = await prisma.$queryRawUnsafe(`SELECT DISTINCT "eventSlug" FROM "EventExhibitor" WHERE "eventSlug" ILIKE '%technobuild%'`);
const rows = await prisma.$queryRawUnsafe(`
  SELECT e.id, e."companyName", e."websiteUrl", e.country, e."companyLinkedInUrl", e.email, e.phone, e."sourceDetailUrl",
         (SELECT dc.id FROM "DiscoveryCompany" dc WHERE e."websiteUrl" IS NOT NULL AND lower(dc.domain) = lower(regexp_replace(regexp_replace(e."websiteUrl", '^https?://(www\\.)?', ''), '/.*$', '')) LIMIT 1) AS "companyId",
         (SELECT count(*)::int FROM "ExhibitorContact" c WHERE c."exhibitorId" = e.id) AS contacts
  FROM "EventExhibitor" e WHERE e."eventSlug" = $1 ORDER BY lower(e."companyName")`, SLUG);
await prisma.$disconnect();
fs.writeFileSync('reports/contact-discovery/technobuild/inventory.json', JSON.stringify({ events, rows }, null, 1));
console.log(events, rows.length, rows.filter(r => r.websiteUrl).length, rows.reduce((a, r) => a + r.contacts, 0));
for (const r of rows) console.log([r.id.slice(0,8), r.companyName, r.websiteUrl, r.country, r.companyId ? 'C' : '-', r.contacts, r.companyLinkedInUrl ? 'LI' : ''].join(' | '));
