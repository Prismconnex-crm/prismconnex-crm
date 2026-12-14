/**
 * Read-only verification of the Batch 1 PDF import:
 *  • every PDF contact (plan.json) exists once under the right exhibitor of the right event, with the PDF's name, title,
 *    email and LinkedIn, the exhibitor's company number (mobileStatus COMPANY) and Company LinkedIn;
 *  • rows that existed before (backup) are unchanged; no new rows outside the five events; no duplicates;
 *  • each exhibitor's People tab, built as the exhibitor API builds it, lists all stored people.
 *   node scripts/contact-discovery/batch-1-pdf/verify.mjs <backup.json>
 */
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";
import { listStoredExhibitorContacts } from "@/lib/contact-discovery/people-store";
import { alwaysShowContactIcons, getCompanyContacts } from "@/lib/companies/company-contacts";
import { normaliseEmail } from "@/lib/contact-discovery/duplicate-check";
import { personNameKey } from "@/lib/contact-discovery/extract";

const dir = path.join(process.cwd(), "reports", "contact-discovery", "batch-1-pdf");
const domainOf = (url: string | null) => { if (!url) return null; try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };
type Plan = { event: string; eventSlug: string; exhibitorId: string; companyName: string; companyPhone: string | null; companyLinkedInUrl: string | null; contacts: Array<{ n: number; fullName: string; jobTitle: string | null; email: string | null; personLinkedInUrl: string | null }> };

async function main() {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, "plan.json"), "utf8")) as Record<string, Plan>;
  const slugs = Array.from(new Set(Object.values(plan).map((p) => p.eventSlug))).concat("kbis-kitchen-and-bath-industry-show-las-vegas-nv-2027-02-02");
  const backup = JSON.parse(fs.readFileSync(process.argv[2], "utf8")) as Array<Record<string, unknown>>;
  const all = (await prisma.$queryRawUnsafe<Array<{ row: Record<string, any> }>>(`SELECT row_to_json(t) AS row FROM "ExhibitorContact" t`)).map((r) => r.row);
  const byId = new Map(all.map((r) => [r.id as string, r]));
  const changedBefore = backup.filter((b) => JSON.stringify(byId.get(b.id as string)) !== JSON.stringify(b)).length;
  const exhibitors = await prisma.$queryRawUnsafe<Array<Record<string, any>>>(`SELECT * FROM "EventExhibitor" WHERE "eventSlug" = ANY($1::text[])`, slugs);
  const exIds = new Set(exhibitors.map((e) => e.id));
  const backupIds = new Set(backup.map((b) => b.id));
  const newRows = all.filter((r) => !backupIds.has(r.id));
  const mismatches: string[] = [];
  let found = 0, mobileOk = 0, liOk = 0;
  for (const p of Object.values(plan)) {
    const rows = all.filter((r) => r.exhibitorId === p.exhibitorId);
    for (const c of p.contacts) {
      const hit = rows.filter((r) => (c.email ? normaliseEmail(r.email) === normaliseEmail(c.email) : personNameKey(r.fullName) === personNameKey(c.fullName)));
      if (hit.length !== 1) { mismatches.push(`#${c.n} ${c.fullName}: ${hit.length} rows`); continue; }
      const r = hit[0];
      found++;
      const diff = [r.fullName !== c.fullName && "name", (r.jobTitle ?? null) !== (c.jobTitle ?? null) && "title", (normaliseEmail(r.email) ?? null) !== (normaliseEmail(c.email) ?? null) && "email", (r.personLinkedInUrl ?? null) !== (c.personLinkedInUrl ?? null) && "linkedin"].filter(Boolean);
      if (diff.length) mismatches.push(`#${c.n} ${c.fullName}: ${diff.join(",")}`);
      if (p.companyPhone ? r.mobile === p.companyPhone && r.mobileStatus === "COMPANY" : !r.mobile) mobileOk++; else mismatches.push(`#${c.n} mobile ${r.mobile}`);
      if ((r.companyLinkedInUrl ?? null) === (p.companyLinkedInUrl ?? null)) liOk++; else mismatches.push(`#${c.n} company LinkedIn ${r.companyLinkedInUrl}`);
    }
  }
  const dup = new Map<string, number>();
  for (const r of all.filter((r) => exIds.has(r.exhibitorId))) { const k = `${r.exhibitorId}|${r.email ? normaliseEmail(r.email) : personNameKey(r.fullName)}`; dup.set(k, (dup.get(k) ?? 0) + 1); }
  const tabs = [];
  for (const e of exhibitors) {
    const stored = await listStoredExhibitorContacts(e.id);
    if (!stored.length) continue;
    const people = getCompanyContacts(domainOf(e.websiteUrl), e as never, stored) ?? [];
    tabs.push({ event: e.eventSlug, company: e.companyName, stored: stored.length, peopleTab: people.length, wrongCompany: people.filter((x) => x.company !== e.companyName).length, iconsAlways: alwaysShowContactIcons(domainOf(e.websiteUrl), e.companyName, e.id, e.eventSlug), withMobile: people.filter((x) => x.mobile).length, withCompanyLinkedIn: people.filter((x) => x.companyLinkedInUrl).length });
  }
  const result = {
    pdfContactsPlanned: Object.values(plan).reduce((s, p) => s + p.contacts.length, 0), foundInDb: found, fieldMismatches: mismatches.length, mobileCorrect: mobileOk, companyLinkedInCorrect: liOk,
    rowsBeforeImport: backup.length, rowsBeforeChanged: changedBefore, newRows: newRows.length, newRowsOutsideFiveEvents: newRows.filter((r) => !exIds.has(r.exhibitorId)).length,
    duplicates: Array.from(dup.values()).filter((n) => n > 1).length,
    peopleTabs: tabs.length, tabsShowingAllStored: tabs.filter((t) => t.peopleTab === t.stored).length, rowsUnderWrongCompany: tabs.reduce((s, t) => s + t.wrongCompany, 0), tabsWithIcons: tabs.filter((t) => t.iconsAlways).length,
  };
  fs.writeFileSync(path.join(dir, "verification.json"), JSON.stringify({ result, mismatches, tabs }, null, 1));
  console.log(JSON.stringify(result, null, 1));
  if (mismatches.length) console.log(mismatches.slice(0, 20));
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
