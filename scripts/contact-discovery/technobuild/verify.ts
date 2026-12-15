/**
 * Read-only verification of the 100+ TECHNOBUILD People-tab import:
 * database counts, rows outside this event unchanged versus the pre-import backup, no duplicates,
 * and each exhibitor's People tab as the exhibitor API builds it (getCompanyContacts + stored rows + icon rule).
 *   node scripts/contact-discovery/technobuild/verify.mjs <backup-file>
 */
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";
import { listStoredExhibitorContacts } from "@/lib/contact-discovery/people-store";
import { alwaysShowContactIcons, getCompanyContacts } from "@/lib/companies/company-contacts";

const SLUG = "100-technobuild-yekaterinburg-2026-09-29";
const dir = path.join(process.cwd(), "reports", "contact-discovery", "technobuild");
const domainOf = (url: string | null) => {
  if (!url) return null;
  try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; }
};

async function main() {
  const backup = JSON.parse(fs.readFileSync(process.argv[2], "utf8")) as Array<Record<string, unknown>>;
  const all = (await prisma.$queryRawUnsafe<Array<{ row: Record<string, unknown> }>>(`SELECT row_to_json(t) AS row FROM "ExhibitorContact" t`)).map((r) => r.row);
  const byId = new Map(all.map((r) => [r.id as string, r]));
  const changed = backup.filter((b) => JSON.stringify(byId.get(b.id as string)) !== JSON.stringify(b)).map((b) => b.id);
  const exhibitors = await prisma.$queryRawUnsafe<Array<Record<string, any>>>(`SELECT * FROM "EventExhibitor" WHERE "eventSlug" = $1 ORDER BY lower("companyName")`, SLUG);
  const ids = new Set(exhibitors.map((e) => e.id));
  const newRows = all.filter((r) => !backup.some((b) => b.id === r.id));
  const outside = newRows.filter((r) => !ids.has(r.exhibitorId as string));
  const tbRows = all.filter((r) => ids.has(r.exhibitorId as string));
  const dupKeys = new Map<string, number>();
  for (const r of tbRows) { const k = `${r.exhibitorId}|${String(r.fullName).toLowerCase()}`; dupKeys.set(k, (dupKeys.get(k) ?? 0) + 1); }
  const [{ bett }] = await prisma.$queryRawUnsafe<Array<{ bett: number }>>(`SELECT count(*)::int AS bett FROM "ExhibitorContact" c JOIN "EventExhibitor" e ON e.id = c."exhibitorId" WHERE e."eventSlug" LIKE 'bett%'`);
  const bettBackup = backup.filter((b) => all.some((r) => r.id === b.id)).length;

  const tabs: Array<Record<string, unknown>> = [];
  for (const e of exhibitors) {
    const stored = await listStoredExhibitorContacts(e.id);
    const people = getCompanyContacts(domainOf(e.websiteUrl), e as never, stored) ?? [];
    tabs.push({
      exhibitorId: e.id, company: e.companyName, stored: stored.length, peopleTab: people.length,
      iconsAlways: alwaysShowContactIcons(domainOf(e.websiteUrl), e.companyName, e.id, e.eventSlug),
      wrongCompany: people.filter((p) => p.company !== e.companyName).length,
      badLinks: people.filter((p) => (p.personLinkedInUrl && !/^https:\/\/([a-z]+\.)?linkedin\.com\/in\//.test(p.personLinkedInUrl)) || (p.companyLinkedInUrl && !/^https:\/\/([a-z]+\.)?linkedin\.com\/company\//.test(p.companyLinkedInUrl))).length,
      withMobile: people.filter((p) => p.mobile).length, withCompanyLinkedIn: people.filter((p) => p.companyLinkedInUrl).length,
      sample: people[0] ? `${people[0].fullName} | ${people[0].mobile ?? "-"} | ${people[0].companyLinkedInUrl ?? "-"}` : null,
    });
  }
  const result = {
    totalRowsNow: all.length, rowsInBackup: backup.length, preExistingRowsChangedOrDeleted: changed.length,
    newRows: newRows.length, newRowsOutsideTechnobuild: outside.length, technobuildRows: tbRows.length,
    duplicateNameRowsWithinCompany: Array.from(dupKeys.values()).filter((n) => n > 1).length,
    bettRowsNow: bett, technobuildExhibitors: exhibitors.length,
    peopleTabsShowingAllStored: tabs.filter((t) => t.stored === t.peopleTab).length,
    tabsWithStoredButHidden: tabs.filter((t) => (t.stored as number) > 0 && t.peopleTab === 0).map((t) => t.company),
    rowsUnderWrongCompany: tabs.reduce((a, t) => a + (t.wrongCompany as number), 0),
    badLinkedInUrls: tabs.reduce((a, t) => a + (t.badLinks as number), 0),
    iconsOnAllTabs: tabs.every((t) => t.iconsAlways),
  };
  void bettBackup;
  fs.writeFileSync(path.join(dir, "verification.json"), JSON.stringify({ result, tabs }, null, 1));
  console.log(result);
  console.table(tabs.filter((t) => (t.stored as number) > 0).map((t) => ({ company: String(t.company).slice(0, 30), stored: t.stored, tab: t.peopleTab, sample: String(t.sample).slice(0, 70) })));
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
