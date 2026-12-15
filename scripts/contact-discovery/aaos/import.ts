/**
 * AAOS Annual Meeting → People tabs. Inserts the verified people in
 * reports/contact-discovery/aaos/progress.json into ExhibitorContact
 * (source "public-web"), the table every exhibitor People tab reads.
 *
 *   node scripts/contact-discovery/aaos/import.mjs            preview only (no writes)
 *   node scripts/contact-discovery/aaos/import.mjs --apply    write (needs CONTACT_DISCOVERY_ALLOW_SHARED_DB=I_HAVE_A_BACKUP)
 *   node scripts/contact-discovery/aaos/import.mjs --rollback --confirm   delete exactly the ledger ids
 *
 * Safety: a verified JSON backup of ExhibitorContact before any write; only exhibitors of this event; per-company
 * transaction with read-back; duplicates (same exhibitor: same email, LinkedIn or name) skipped; insert-only, so
 * nothing existing is changed or deleted. Re-runs are idempotent (pre-check + unique exhibitorId/source/externalId).
 * No Prospeo or paid service is imported or called.
 */
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";
import { assertWritableDatabase, databaseHost, externalIdFor, importCompanyContacts, rollbackLedger, type PeopleStore } from "@/lib/contact-discovery/people-store";
import { personNameKey } from "@/lib/contact-discovery/extract";
import { normaliseEmail } from "@/lib/contact-discovery/duplicate-check";
import { linkedInProfileKey } from "@/lib/prospeo/map";
import type { ContactCandidate } from "@/lib/contact-discovery/candidates";

const SLUG = "aaos-annual-meeting-las-vegas-nv-2027-03-03";
const dir = path.join(process.cwd(), "reports", "contact-discovery", "aaos");
const progressPath = path.join(dir, "progress.json");
const ledgerPath = path.join(dir, "import-ledger.jsonl");
const has = (f: string) => process.argv.includes(`--${f}`);
const store = prisma as unknown as PeopleStore;
const log = (line: string) => {
  console.log(line);
  fs.appendFileSync(path.join(dir, "import.log"), `${new Date().toISOString()} ${line}\n`);
};

type Contact = {
  fullName: string; nameRu?: string; jobTitle: string; companyName: string; email: string | null; mobile: string | null;
  personLinkedInUrl: string | null; companyLinkedInUrl: string | null; country: string; sourceUrl: string;
  uploadStatus?: string; uploadReason?: string | null; rowId?: string | null;
};
type Entry = { exhibitorId: string; companyName: string; status: string; contacts: Contact[]; upload?: Record<string, unknown> };

async function backup() {
  const file = path.join(dir, `backup-ExhibitorContact-${Date.now()}.json`);
  const rows = (await prisma.$queryRawUnsafe<Array<{ row: Record<string, unknown> }>>(`SELECT row_to_json(t) AS row FROM "ExhibitorContact" t ORDER BY id`)).map((r) => r.row);
  fs.writeFileSync(file, JSON.stringify(rows));
  const reread = JSON.parse(fs.readFileSync(file, "utf8")) as unknown[];
  const [{ n }] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "ExhibitorContact"`);
  if (reread.length !== n) throw new Error(`Backup has ${reread.length} rows, table has ${n}. Nothing imported.`);
  log(`Backup verified: ${n} ExhibitorContact rows → ${path.relative(process.cwd(), file)}`);
}

async function main() {
  if (has("rollback")) {
    assertWritableDatabase(process.env.DATABASE_URL);
    const ids = fs.existsSync(ledgerPath) ? fs.readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id as string) : [];
    if (!has("confirm")) return log(`Rollback dry run: ${ids.length} row(s) would be deleted. Add --confirm.`);
    log(`Rollback: deleted ${await rollbackLedger(store, ids)} of ${ids.length} ledger row(s).`);
    fs.renameSync(ledgerPath, ledgerPath.replace(/\.jsonl$/, `.rolled-back-${Date.now()}.jsonl`));
    return;
  }
  const apply = has("apply");
  if (apply) {
    assertWritableDatabase(process.env.DATABASE_URL);
    await backup();
  }
  log(`Mode: ${apply ? `APPLY → ${databaseHost(process.env.DATABASE_URL)}` : "preview (no writes)"}`);

  const progress = JSON.parse(fs.readFileSync(progressPath, "utf8")) as Record<string, Entry>;
  const live = new Map(
    (await prisma.$queryRawUnsafe<Array<{ id: string; companyName: string }>>(`SELECT id, "companyName" FROM "EventExhibitor" WHERE "eventSlug" = $1`, SLUG)).map((r) => [r.id, r])
  );
  const totals = { companies: 0, inserted: 0, duplicates: 0, failed: 0, wouldInsert: 0 };
  for (const entry of Object.values(progress)) {
    if (!entry.contacts.length) continue;
    const ex = live.get(entry.exhibitorId);
    if (!ex || ex.companyName !== entry.companyName) {
      entry.contacts.forEach((c) => Object.assign(c, { uploadStatus: "Not uploaded", uploadReason: "exhibitor no longer in this event with the same name" }));
      totals.failed += entry.contacts.length;
      continue;
    }
    // Everyone already on this exhibitor's People tab (all sources).
    const existing = await store.exhibitorContact.findMany({ where: { exhibitorId: ex.id } });
    const seen = {
      email: new Set(existing.map((r) => normaliseEmail(r.email)).filter(Boolean) as string[]),
      li: new Set(existing.map((r) => linkedInProfileKey(r.personLinkedInUrl)).filter(Boolean) as string[]),
      name: new Set(existing.map((r) => personNameKey(r.fullName)).filter(Boolean)),
      ext: new Set(existing.map((r) => `${r.source}|${r.externalId}`)),
    };
    const toInsert: Array<{ c: Contact; cand: ContactCandidate }> = [];
    for (const c of entry.contacts) {
      if (c.uploadStatus === "Inserted" && c.rowId) continue; // done in an earlier run
      const email = normaliseEmail(c.email);
      const li = linkedInProfileKey(c.personLinkedInUrl);
      const nameKey = personNameKey(c.fullName);
      const ext = `public-web|${externalIdFor(c)}`;
      const dup = (email && seen.email.has(email) && "same email") || (li && seen.li.has(li) && "same LinkedIn profile") || (seen.ext.has(ext) && "already imported") || (nameKey && seen.name.has(nameKey) && "same name already on this People tab");
      if (dup) {
        Object.assign(c, { uploadStatus: "Duplicate - skipped", uploadReason: dup });
        totals.duplicates++;
        continue;
      }
      if (email) seen.email.add(email);
      if (li) seen.li.add(li);
      if (nameKey) seen.name.add(nameKey);
      seen.ext.add(ext);
      const cand = {
        exhibitorId: ex.id, fullName: c.fullName, personLinkedInUrl: c.personLinkedInUrl, companyName: ex.companyName,
        jobTitle: c.jobTitle, email: c.email, phone: c.mobile, country: c.country,
      } as unknown as ContactCandidate;
      toInsert.push({ c, cand });
    }
    if (!toInsert.length) continue;
    totals.companies++;
    if (!apply) {
      toInsert.forEach(({ c }) => Object.assign(c, { uploadStatus: "Proposed - insert", uploadReason: null }));
      totals.wouldInsert += toInsert.length;
      continue;
    }
    // Chunks of 10 per transaction: a large company in one transaction outlived the pooler's transaction timeout.
    const outcomes: Awaited<ReturnType<typeof importCompanyContacts>> = [];
    for (let k = 0; k < toInsert.length; k += 10) {
      outcomes.push(...(await importCompanyContacts(store, toInsert.slice(k, k + 10).map((t) => t.cand), toInsert[0].c.companyLinkedInUrl, (e) => fs.appendFileSync(ledgerPath, JSON.stringify(e) + "\n"))));
    }
    outcomes.forEach((o, i) => {
      const c = toInsert[i].c;
      if (o.status === "Imported") {
        Object.assign(c, { uploadStatus: "Inserted", uploadReason: null, rowId: o.id });
        totals.inserted++;
      } else {
        Object.assign(c, { uploadStatus: "Not uploaded", uploadReason: `${o.status}: ${o.error}`, rowId: o.id ?? null });
        totals.failed++;
      }
    });
    log(`${ex.companyName}: ${outcomes.filter((o) => o.status === "Imported").length}/${outcomes.length} inserted`);
    fs.writeFileSync(progressPath, JSON.stringify(progress, null, 1)); // save after every company
  }
  fs.writeFileSync(progressPath, JSON.stringify(progress, null, 1));
  log(`Totals: ${JSON.stringify(totals)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
