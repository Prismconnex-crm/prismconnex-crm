/**
 * Batch 1 PDF → People tabs of the five events. Reads reports/contact-discovery/batch-1-pdf/plan.json.
 *
 *   node scripts/contact-discovery/batch-1-pdf/import.mjs            preview (no writes)
 *   node scripts/contact-discovery/batch-1-pdf/import.mjs --apply    write (needs CONTACT_DISCOVERY_ALLOW_SHARED_DB=I_HAVE_A_BACKUP)
 *   node scripts/contact-discovery/batch-1-pdf/import.mjs --rollback --confirm   delete exactly the inserted ledger ids
 *
 * Per exhibitor (resumable via import-progress.json; a failure is recorded and the run continues):
 *  • existing People-tab rows of that exhibitor are matched by email, else by name; a match is updated (only empty
 *    fields are filled, never overwritten), otherwise the contact is inserted through importCompanyContacts — the same
 *    ExhibitorContact rows (source "public-web") the BETT People tab shows — in transactions of 10 with read-back;
 *  • the exhibitor's company number goes into every contact's mobile with mobileStatus "COMPANY" (a shared number,
 *    not a personal mobile); a row that already has a personal mobile keeps it;
 *  • the exhibitor's Company LinkedIn goes on every contact that has none.
 * A JSON backup of ExhibitorContact is written and verified before the first write. No Prospeo or paid service is used.
 */
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";
import { assertWritableDatabase, databaseHost, externalIdFor, importCompanyContacts, rollbackLedger, type PeopleStore } from "@/lib/contact-discovery/people-store";
import { personNameKey } from "@/lib/contact-discovery/extract";
import { normaliseEmail } from "@/lib/contact-discovery/duplicate-check";
import type { ContactCandidate } from "@/lib/contact-discovery/candidates";

const dir = path.join(process.cwd(), "reports", "contact-discovery", "batch-1-pdf");
const ledgerPath = path.join(dir, "import-ledger.jsonl");
const progressPath = path.join(dir, "import-progress.json");
const has = (f: string) => process.argv.includes(`--${f}`);
const store = prisma as unknown as PeopleStore;
const log = (line: string) => {
  console.log(line);
  fs.appendFileSync(path.join(dir, "import.log"), `${new Date().toISOString()} ${line}\n`);
};
type PlanContact = { n: number; fullName: string; jobTitle: string | null; email: string | null; personLinkedInUrl: string | null; country: string | null; sourceUrl: string | null };
type Plan = { event: string; eventSlug: string; exhibitorId: string; companyName: string; companyPhone: string | null; companyLinkedInUrl: string | null; contacts: PlanContact[] };
type Row = { id: string; exhibitorId: string; source: string; fullName: string; jobTitle: string | null; email: string | null; personLinkedInUrl: string | null; mobile: string | null; mobileStatus: string | null; companyLinkedInUrl: string | null; country: string | null };

async function main() {
  if (has("rollback")) {
    assertWritableDatabase(process.env.DATABASE_URL);
    const ids = fs.existsSync(ledgerPath) ? fs.readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id as string) : [];
    if (!has("confirm")) return log(`Rollback dry run: ${ids.length} row(s) would be deleted. Add --confirm.`);
    log(`Rollback: deleted ${await rollbackLedger(store, ids)} of ${ids.length} ledger row(s).`);
    fs.renameSync(ledgerPath, ledgerPath.replace(/\.jsonl$/, `.rolled-back-${Date.now()}.jsonl`));
    if (fs.existsSync(progressPath)) fs.renameSync(progressPath, progressPath.replace(/\.json$/, `.rolled-back-${Date.now()}.json`));
    return;
  }
  const apply = has("apply");
  const plan = JSON.parse(fs.readFileSync(path.join(dir, "plan.json"), "utf8")) as Record<string, Plan>;
  const progress: Record<string, Record<string, unknown>> = fs.existsSync(progressPath) ? JSON.parse(fs.readFileSync(progressPath, "utf8")) : {};
  if (apply) {
    assertWritableDatabase(process.env.DATABASE_URL);
    if (!fs.readdirSync(dir).some((f) => f.startsWith("backup-ExhibitorContact-"))) {
      const file = path.join(dir, `backup-ExhibitorContact-${Date.now()}.json`);
      const rows = (await prisma.$queryRawUnsafe<Array<{ row: unknown }>>(`SELECT row_to_json(t) AS row FROM "ExhibitorContact" t ORDER BY id`)).map((r) => r.row);
      fs.writeFileSync(file, JSON.stringify(rows));
      const [{ n }] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "ExhibitorContact"`);
      if ((JSON.parse(fs.readFileSync(file, "utf8")) as unknown[]).length !== n) throw new Error("Backup verification failed; nothing written.");
      log(`Backup verified: ${n} ExhibitorContact rows → ${path.relative(process.cwd(), file)}`);
    }
  }
  log(`Mode: ${apply ? `APPLY → ${databaseHost(process.env.DATABASE_URL)}` : "preview (no writes)"}`);

  for (const p of Object.values(plan)) {
    if (apply && progress[p.exhibitorId]?.status === "Updated") continue; // resume
    const res = { event: p.event, companyName: p.companyName, contacts: p.contacts.length, inserted: 0, updated: 0, unchanged: 0, mobileApplied: 0, linkedInApplied: 0, keptPersonalMobile: 0, status: "", error: null as string | null };
    try {
      const [ex] = await prisma.$queryRawUnsafe<Array<{ id: string; eventSlug: string; companyName: string }>>(`SELECT id, "eventSlug", "companyName" FROM "EventExhibitor" WHERE id = $1`, p.exhibitorId);
      if (!ex || ex.eventSlug !== p.eventSlug || ex.companyName !== p.companyName) throw new Error("exhibitor/event mismatch in the CRM");
      const existing = await prisma.$queryRawUnsafe<Row[]>(`SELECT id, "exhibitorId", source, "fullName", "jobTitle", email, "personLinkedInUrl", mobile, "mobileStatus", "companyLinkedInUrl", country FROM "ExhibitorContact" WHERE "exhibitorId" = $1`, p.exhibitorId);
      const byEmail = new Map(existing.filter((r) => r.email).map((r) => [normaliseEmail(r.email)!, r]));
      const byName = new Map(existing.map((r) => [personNameKey(r.fullName), r]));
      const toInsert: ContactCandidate[] = [];
      const toUpdate: Array<{ row: Row; c: PlanContact }> = [];
      for (const c of p.contacts) {
        const email = normaliseEmail(c.email);
        const match = email ? byEmail.get(email) : byName.get(personNameKey(c.fullName));
        if (match) { toUpdate.push({ row: match, c }); continue; }
        toInsert.push({ exhibitorId: p.exhibitorId, fullName: c.fullName, personLinkedInUrl: c.personLinkedInUrl, companyName: p.companyName, jobTitle: c.jobTitle, email: c.email, phone: p.companyPhone, country: c.country } as unknown as ContactCandidate);
      }
      if (!apply) {
        res.inserted = toInsert.length; res.updated = toUpdate.length; res.status = "Preview";
      } else {
        const insertedIds: string[] = [];
        for (let k = 0; k < toInsert.length; k += 10) {
          const out = await importCompanyContacts(store, toInsert.slice(k, k + 10), p.companyLinkedInUrl, (e) => fs.appendFileSync(ledgerPath, JSON.stringify({ ...e, n: p.contacts.find((c) => externalIdFor(c) === e.externalId)?.n }) + "\n"));
          const bad = out.filter((o) => o.status !== "Imported");
          if (bad.length) throw new Error(`insert: ${bad[0].status} ${bad[0].error ?? ""}`);
          insertedIds.push(...out.map((o) => o.id!));
        }
        res.inserted = insertedIds.length;
        await prisma.$transaction(async (tx) => {
          // New rows carry the company number in mobile; mark it as the shared company number.
          if (insertedIds.length && p.companyPhone) await tx.$executeRawUnsafe(`UPDATE "ExhibitorContact" SET "mobileStatus" = 'COMPANY' WHERE id = ANY($1::text[]) AND mobile = $2`, insertedIds, p.companyPhone);
          for (const { row, c } of toUpdate) {
            // Fill only what is empty; a personal mobile (status not COMPANY) is never replaced.
            const n = await tx.$executeRawUnsafe(
              `UPDATE "ExhibitorContact" SET "jobTitle" = COALESCE("jobTitle", $2), email = COALESCE(email, $3), "personLinkedInUrl" = COALESCE("personLinkedInUrl", $4),
                 country = COALESCE(country, $5), "companyLinkedInUrl" = COALESCE("companyLinkedInUrl", $6),
                 mobile = CASE WHEN mobile IS NULL THEN $7 ELSE mobile END,
                 "mobileStatus" = CASE WHEN mobile IS NULL AND $7::text IS NOT NULL THEN 'COMPANY' ELSE "mobileStatus" END, "updatedAt" = now()
               WHERE id = $1`, row.id, c.jobTitle, normaliseEmail(c.email), c.personLinkedInUrl, c.country, p.companyLinkedInUrl, p.companyPhone);
            if (n !== 1) throw new Error(`update of ${row.id} touched ${n} rows`);
          }
        });
        res.updated = toUpdate.length;
        // Read back every row of this exhibitor that the PDF covers.
        const back = await prisma.$queryRawUnsafe<Row[]>(`SELECT id, "exhibitorId", source, "fullName", "jobTitle", email, "personLinkedInUrl", mobile, "mobileStatus", "companyLinkedInUrl", country FROM "ExhibitorContact" WHERE "exhibitorId" = $1`, p.exhibitorId);
        for (const c of p.contacts) {
          const r = back.find((b) => (c.email ? normaliseEmail(b.email) === normaliseEmail(c.email) : personNameKey(b.fullName) === personNameKey(c.fullName)));
          if (!r) throw new Error(`read-back: #${c.n} ${c.fullName} not found`);
          if (p.companyPhone && !r.mobile) throw new Error(`read-back: #${c.n} has no mobile`);
          if (p.companyLinkedInUrl && !r.companyLinkedInUrl) throw new Error(`read-back: #${c.n} has no company LinkedIn`);
          if (r.mobile === p.companyPhone && r.mobileStatus === "COMPANY") res.mobileApplied++;
          else if (r.mobile && r.mobileStatus !== "COMPANY") res.keptPersonalMobile++;
          if (p.companyLinkedInUrl && r.companyLinkedInUrl === p.companyLinkedInUrl) res.linkedInApplied++;
        }
        res.status = "Updated";
      }
    } catch (e) {
      res.status = "Failed";
      res.error = (e as Error).message;
    }
    if (apply) {
      progress[p.exhibitorId] = { ...res, at: new Date().toISOString() };
      fs.writeFileSync(progressPath, JSON.stringify(progress, null, 1));
    }
    log(`${p.event} | ${p.companyName}: ${res.contacts} contacts → +${res.inserted} new, ${res.updated} existing updated; mobile ${res.mobileApplied} (${p.companyPhone ?? "none"}); company LinkedIn ${res.linkedInApplied} — ${res.status}${res.error ? ` (${res.error})` : ""}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
