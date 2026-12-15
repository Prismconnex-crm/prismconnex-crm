// @ts-nocheck -- one-off verification script, bundled by esbuild (see README).
// Read-only: build every TECHNOBUILD / AAOS People tab exactly as GET /api/exhibitors/[id] does, plus 4MATRIX.
import fs from "node:fs";
import { prisma } from "@/lib/db/prisma";
import { listStoredExhibitorContacts } from "@/lib/contact-discovery/people-store";
import { alwaysShowContactIcons, getCompanyContacts } from "@/lib/companies/company-contacts";
const SLUGS = ["100-technobuild-yekaterinburg-2026-09-29", "aaos-annual-meeting-las-vegas-nv-2027-03-03"];
const domainOf = (u: string | null) => { if (!u) return null; try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };
const LI_IN = /^https:\/\/www\.linkedin\.com\/in\/[^/?#\s]+$/, LI_CO = /^https:\/\/www\.linkedin\.com\/company\/[^/?#\s]+$/;
async function main() {
  const report: Record<string, any> = {};
  for (const slug of SLUGS) {
    const exs = await prisma.$queryRawUnsafe<any[]>(`SELECT * FROM "EventExhibitor" WHERE "eventSlug" = $1`, slug);
    const r = { companiesChecked: exs.length, companiesWithPeople: 0, companyLinkedIn: 0, contacts: 0, contactLinkedIn: 0, rowsWithIconPair: 0, badUrls: 0, rowsCompanyLinkedIn: 0, tabsMissingIconRule: 0, companyLinkedInMismatch: 0 };
    for (const e of exs) {
      const stored = await listStoredExhibitorContacts(e.id);
      if (!stored.length) continue;
      const domain = domainOf(e.websiteUrl);
      const people = getCompanyContacts(domain, e, stored) ?? [];
      const icons = alwaysShowContactIcons(domain, e.companyName, e.id, e.eventSlug);
      r.companiesWithPeople++; if (e.companyLinkedInUrl) r.companyLinkedIn++;
      if (!icons) r.tabsMissingIconRule++;
      for (const p of people) {
        r.contacts++;
        if (p.personLinkedInUrl) r.contactLinkedIn++;
        if (p.personLinkedInUrl || icons) r.rowsWithIconPair++;
        if (p.companyLinkedInUrl) r.rowsCompanyLinkedIn++;
        if ((p.companyLinkedInUrl ?? null) !== (e.companyLinkedInUrl ?? null)) r.companyLinkedInMismatch++;
        if ((p.personLinkedInUrl && !LI_IN.test(p.personLinkedInUrl)) || (p.companyLinkedInUrl && !LI_CO.test(p.companyLinkedInUrl.replace(/\.$/, "")))) r.badUrls++;
      }
    }
    report[slug] = r;
  }
  const fm = getCompanyContacts("4matrixcloud.com", null, []) ?? [];
  report["4matrix"] = { contacts: fm.length, withPersonLinkedIn: fm.filter((c) => c.personLinkedInUrl).length, companyLinkedIn: [...new Set(fm.map((c) => c.companyLinkedInUrl))], iconRule: alwaysShowContactIcons("4matrixcloud.com"), messagingUrls: fm.filter((c) => c.messagingUrl).length };
  fs.writeFileSync("reports/linkedin-update/verification.json", JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report, null, 1));
  await prisma.$disconnect();
}
main();
