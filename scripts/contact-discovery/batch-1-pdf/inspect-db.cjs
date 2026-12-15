// Read-only: find the five events and their exhibitors + existing People-tab rows.
const { PrismaClient } = require('@prisma/client');
const fs = require('fs');
const p = new PrismaClient();
(async () => {
  const pats = ['%dts%dental%', '%aquatech%amsterdam%', '%pumps%valves%zurich%', '%kbis%', '%hd-expo%'];
  const out = {};
  for (const pat of pats) {
    const ev = await p.$queryRawUnsafe(`SELECT "eventSlug", count(*)::int n, count(*) FILTER (WHERE "websiteUrl" IS NOT NULL)::int web, count(*) FILTER (WHERE phone IS NOT NULL)::int phone, count(*) FILTER (WHERE "companyLinkedInUrl" IS NOT NULL)::int li FROM "EventExhibitor" WHERE "eventSlug" ILIKE $1 GROUP BY 1`, pat);
    console.log(pat, JSON.stringify(ev));
    for (const e of ev) {
      out[e.eventSlug] = await p.$queryRawUnsafe(`SELECT x.id, x."companyName", x."websiteUrl", x.phone, x."companyLinkedInUrl", x.country, (SELECT count(*)::int FROM "ExhibitorContact" c WHERE c."exhibitorId" = x.id) contacts FROM "EventExhibitor" x WHERE x."eventSlug" = $1`, e.eventSlug);
    }
  }
  fs.writeFileSync('reports/contact-discovery/batch-1-pdf/db-exhibitors.json', JSON.stringify(out, null, 1));
  await p.$disconnect();
})();
