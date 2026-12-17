// READ-ONLY: rebuild each in-scope People tab exactly like GET /api/exhibitors/[id] and render the real
// CompanyPeopleTable component to HTML, then check rows, icons, links and mobile cells.
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prisma } from "@/lib/db/prisma";
import { listStoredExhibitorContacts } from "@/lib/contact-discovery/people-store";
import { getCompanyContacts, alwaysShowContactIcons } from "@/lib/companies/company-contacts";
import { CompanyPeopleTable } from "@/components/crm/company-people-table";
const dir = "reports/contact-discovery/batch-50";
const ev: any[] = JSON.parse(fs.readFileSync(`${dir}/events.json`, "utf8"));
const domainOf = (u: string | null) => { if (!u) return null; try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };
async function main() {
  const slugs = ev.map((e) => e[2]).filter(Boolean);
  const ex = await prisma.$queryRawUnsafe<any[]>(`SELECT DISTINCT e.* FROM "EventExhibitor" e JOIN "ExhibitorContact" c ON c."exhibitorId" = e.id WHERE e."eventSlug" = ANY($1::text[])`, slugs);
  const out: Record<string, any> = {};
  const problems: string[] = [];
  for (const e of ex) {
    const s = (out[e.eventSlug] ??= { tabs: 0, rows: 0, rowsWithPersonLinkedIn: 0, linkedinAnchors: 0, paperPlanes: 0, companyLinkedInAnchors: 0, rowsWithMobile: 0, mobileCells: 0, problems: 0 });
    const stored = await listStoredExhibitorContacts(e.id);
    const domain = domainOf(e.websiteUrl);
    const people = getCompanyContacts(domain, e, stored) ?? [];
    const html = renderToStaticMarkup(React.createElement(CompanyPeopleTable, { contacts: people.map((p) => ({ ...p, email: p.email ? { state: "revealed" as const, email: p.email } : null })), alwaysShowIcons: alwaysShowContactIcons(domain, e.companyName, e.id, e.eventSlug) }));
    const rows = Array.from(html.matchAll(/<tr class="h-\[63px\][^"]*">([\s\S]*?)<\/tr>/g), (m) => m[1]);
    s.tabs++; s.rows += rows.length;
    if (rows.length !== people.length || people.length < stored.length) { s.problems++; problems.push(`${e.companyName}: rows ${rows.length} people ${people.length} stored ${stored.length}`); }
    rows.forEach((row, i) => {
      const p = people[i]; const cells = Array.from(row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g), (m) => m[1]);
      if (p.personLinkedInUrl) {
        s.rowsWithPersonLinkedIn++;
        const a = cells[1].includes(`href="${p.personLinkedInUrl.replace(/&/g, "&amp;")}"`); const icons = (cells[1].match(/size-9/g) || []).length;
        if (a) s.linkedinAnchors++; if (icons >= 2) s.paperPlanes++;
        if (!a || icons < 2) { s.problems++; problems.push(`${e.companyName}/${p.fullName}: contact LinkedIn cell anchor=${a} icons=${icons}`); }
      }
      if (p.companyLinkedInUrl) { if (cells[3].includes(`href="${p.companyLinkedInUrl.replace(/&/g, "&amp;")}"`)) s.companyLinkedInAnchors++; else { s.problems++; problems.push(`${e.companyName}/${p.fullName}: company LinkedIn anchor missing`); } }
      if (p.mobile) { s.rowsWithMobile++; if (cells[6].includes(p.mobile.replace(/&/g, "&amp;"))) s.mobileCells++; else { s.problems++; problems.push(`${e.companyName}/${p.fullName}: mobile not shown`); } }
    });
  }
  const bett = await prisma.$queryRawUnsafe<any[]>(`SELECT count(*)::int n, max(c."updatedAt") last FROM "ExhibitorContact" c JOIN "EventExhibitor" e ON e.id = c."exhibitorId" WHERE e."eventSlug" = 'bett-show-london-2027-01-20'`);
  const bettEx = await prisma.$queryRawUnsafe<any[]>(`SELECT md5(string_agg(id || coalesce("companyLinkedInUrl",'') || coalesce(phone,''), ',' ORDER BY id)) h FROM "EventExhibitor" WHERE "eventSlug" = 'bett-show-london-2027-01-20'`);
  fs.writeFileSync(`${dir}/frontend-verification.json`, JSON.stringify({ at: new Date().toISOString(), events: out, problems: problems.slice(0, 200), problemCount: problems.length, bett: { contacts: bett[0].n, lastUpdated: bett[0].last, exhibitorHash: bettEx[0].h } }, null, 1));
  const t = Object.values(out).reduce((a: any, s: any) => { for (const k in s) a[k] = (a[k] ?? 0) + s[k]; return a; }, {});
  console.log(JSON.stringify({ totals: t, problems: problems.length, sample: problems.slice(0, 5), bett: bett[0] }));
  await prisma.$disconnect();
}
main();
