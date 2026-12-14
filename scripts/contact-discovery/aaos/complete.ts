/**
 * AAOS Annual Meeting: fill the missing Mobile Number and Company LinkedIn of every People-tab contact the AAOS
 * import created (ids in import-ledger.jsonl, source "public-web"), from completion-plan.json.
 *
 *   node scripts/contact-discovery/aaos/complete.mjs            preview (no writes)
 *   node scripts/contact-discovery/aaos/complete.mjs --apply    write (needs CONTACT_DISCOVERY_ALLOW_SHARED_DB=I_HAVE_A_BACKUP)
 *   node scripts/contact-discovery/aaos/complete.mjs --undo --confirm   restore the affected rows from the backup
 *
 * Rules: only fill a field that is empty (a personal mobile or an existing Company LinkedIn is never overwritten);
 * the company number is tagged mobileStatus "COMPANY" so it is not presented as a verified personal mobile;
 * names, titles, emails and personal LinkedIn URLs are never written. The exhibitor (company) record gets the
 * verified Company LinkedIn only where its companyLinkedInUrl is empty. One transaction per company, with
 * read-back; progress saved after each company (completion-progress.json), so a re-run resumes.
 */
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";
import { assertWritableDatabase, databaseHost } from "@/lib/contact-discovery/people-store";

const SLUG = "aaos-annual-meeting-las-vegas-nv-2027-03-03";
const dir = path.join(process.cwd(), "reports", "contact-discovery", "aaos");
const has = (f: string) => process.argv.includes(`--${f}`);
const log = (line: string) => {
  console.log(line);
  fs.appendFileSync(path.join(dir, "complete.log"), `${new Date().toISOString()} ${line}\n`);
};
type Plan = { exhibitorId: string; companyName: string; phone: string | null; phoneSource: string; companyLinkedInUrl: string | null; linkedInEvidence: string; replaceUnverifiedLinkedIn?: string | null };
type Row = { id: string; exhibitorId: string; source: string; fullName: string; mobile: string | null; mobileStatus: string | null; companyLinkedInUrl: string | null };

async function main() {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, "completion-plan.json"), "utf8")) as Record<string, Plan>;
  const ledgerIds = fs.readFileSync(path.join(dir, "import-ledger.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id as string);
  const progressPath = path.join(dir, "completion-progress.json");
  const progress: Record<string, Record<string, unknown>> = fs.existsSync(progressPath) ? JSON.parse(fs.readFileSync(progressPath, "utf8")) : {};

  if (has("undo")) {
    assertWritableDatabase(process.env.DATABASE_URL);
    const file = fs.readdirSync(dir).filter((f) => f.startsWith("backup-before-completion-")).sort().pop();
    if (!file) throw new Error("No completion backup found.");
    const b = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as { contacts: Row[]; exhibitors: Array<{ id: string; companyLinkedInUrl: string | null }> };
    if (!has("confirm")) return log(`Undo dry run: would restore ${b.contacts.length} contact rows and ${b.exhibitors.length} exhibitors from ${file}. Add --confirm.`);
    await prisma.$transaction(async (tx) => {
      for (const c of b.contacts) await tx.$executeRawUnsafe(`UPDATE "ExhibitorContact" SET mobile = $2, "mobileStatus" = $3, "companyLinkedInUrl" = $4 WHERE id = $1`, c.id, c.mobile, c.mobileStatus, c.companyLinkedInUrl);
      for (const e of b.exhibitors) await tx.$executeRawUnsafe(`UPDATE "EventExhibitor" SET "companyLinkedInUrl" = $2 WHERE id = $1`, e.id, e.companyLinkedInUrl);
    });
    fs.renameSync(progressPath, progressPath.replace(/\.json$/, `.undone-${Date.now()}.json`));
    return log(`Undo: restored ${b.contacts.length} contact rows and ${b.exhibitors.length} exhibitors.`);
  }

  const apply = has("apply");
  const exhibitors = await prisma.$queryRawUnsafe<Array<{ id: string; companyName: string; companyLinkedInUrl: string | null }>>(
    `SELECT id, "companyName", "companyLinkedInUrl" FROM "EventExhibitor" WHERE "eventSlug" = $1 ORDER BY lower("companyName")`, SLUG);
  const rows = await prisma.$queryRawUnsafe<Row[]>(
    `SELECT c.id, c."exhibitorId", c.source, c."fullName", c.mobile, c."mobileStatus", c."companyLinkedInUrl"
     FROM "ExhibitorContact" c JOIN "EventExhibitor" e ON e.id = c."exhibitorId" WHERE e."eventSlug" = $1`, SLUG);
  const ledger = new Set(ledgerIds);
  const notOurs = rows.filter((r) => !ledger.has(r.id));
  log(`Mode: ${apply ? `APPLY → ${databaseHost(process.env.DATABASE_URL)}` : "preview (no writes)"}; ${exhibitors.length} exhibitors, ${rows.length} People-tab rows (${rows.length - notOurs.length} from the AAOS import, ${notOurs.length} other)`);

  if (apply) {
    assertWritableDatabase(process.env.DATABASE_URL);
    if (!fs.readdirSync(dir).some((f) => f.startsWith("backup-before-completion-"))) {
      const file = path.join(dir, `backup-before-completion-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify({ contacts: rows, exhibitors: exhibitors.map((e) => ({ id: e.id, companyLinkedInUrl: e.companyLinkedInUrl })) }));
      const reread = JSON.parse(fs.readFileSync(file, "utf8"));
      if (reread.contacts.length !== rows.length || reread.exhibitors.length !== exhibitors.length) throw new Error("Backup verification failed; nothing written.");
      log(`Backup verified: ${rows.length} contact rows + ${exhibitors.length} exhibitors → ${path.relative(process.cwd(), file)}`);
    }
  }

  for (const ex of exhibitors) {
    const p = plan[ex.id];
    const mine = rows.filter((r) => r.exhibitorId === ex.id && ledger.has(r.id));
    const result = { companyName: ex.companyName, contactsChecked: mine.length, phone: p?.phone ?? null, companyLinkedInUrl: p?.companyLinkedInUrl ?? null,
      mobileFilled: 0, mobileKeptPersonal: 0, mobileAlreadyCompany: 0, linkedInFilled: 0, linkedInKept: 0, exhibitorLinkedInUpdated: false, status: "", error: null as string | null };
    try {
      if (!p) throw new Error("no completion plan for this exhibitor");
      const mobileTargets = mine.filter((r) => !r.mobile && p.phone);
      result.mobileKeptPersonal = mine.filter((r) => r.mobile && r.mobileStatus !== "COMPANY").length;
      result.mobileAlreadyCompany = mine.filter((r) => r.mobile && r.mobileStatus === "COMPANY").length;
      // Our own imported rows may carry the directory's Company LinkedIn URL; when verification rejected it, the verified page replaces it.
      const liTargets = mine.filter((r) => p.companyLinkedInUrl && (!r.companyLinkedInUrl || (p.replaceUnverifiedLinkedIn && r.companyLinkedInUrl === p.replaceUnverifiedLinkedIn)));
      result.linkedInKept = mine.filter((r) => r.companyLinkedInUrl && !liTargets.includes(r)).length;
      const exhibitorNeedsLi = !!p.companyLinkedInUrl && !ex.companyLinkedInUrl;
      if (apply && (mobileTargets.length || liTargets.length || exhibitorNeedsLi)) {
        await prisma.$transaction(async (tx) => {
          let n = 0;
          // One set-based statement per field (a row-by-row loop outlived the pooler's transaction timeout on 50-row companies).
          if (mobileTargets.length) n = await tx.$executeRawUnsafe(`UPDATE "ExhibitorContact" SET mobile = $2, "mobileStatus" = 'COMPANY', "updatedAt" = now() WHERE id = ANY($1::text[]) AND mobile IS NULL AND source = 'public-web'`, mobileTargets.map((r) => r.id), p.phone);
          if (n !== mobileTargets.length) throw new Error(`mobile: ${n}/${mobileTargets.length} rows updated`);
          n = 0;
          if (liTargets.length) n = await tx.$executeRawUnsafe(`UPDATE "ExhibitorContact" SET "companyLinkedInUrl" = $2, "updatedAt" = now() WHERE id = ANY($1::text[]) AND ("companyLinkedInUrl" IS NULL OR "companyLinkedInUrl" = $3) AND source = 'public-web'`, liTargets.map((r) => r.id), p.companyLinkedInUrl, p.replaceUnverifiedLinkedIn ?? '');
          if (n !== liTargets.length) throw new Error(`company LinkedIn: ${n}/${liTargets.length} rows updated`);
          if (exhibitorNeedsLi) {
            n = await tx.$executeRawUnsafe(`UPDATE "EventExhibitor" SET "companyLinkedInUrl" = $2 WHERE id = $1 AND "eventSlug" = $3 AND "companyLinkedInUrl" IS NULL`, ex.id, p.companyLinkedInUrl, SLUG);
            if (n !== 1) throw new Error("exhibitor LinkedIn not updated");
          }
        });
        // Read back.
        const back = await prisma.$queryRawUnsafe<Row[]>(`SELECT id, mobile, "mobileStatus", "companyLinkedInUrl" FROM "ExhibitorContact" WHERE id = ANY($1::text[])`, mine.map((r) => r.id));
        const bad = back.filter((b) => (p.phone && b.mobile == null) || (p.companyLinkedInUrl && b.companyLinkedInUrl == null));
        if (bad.length) throw new Error(`read-back: ${bad.length} row(s) still missing a value`);
      }
      result.mobileFilled = mobileTargets.length;
      result.linkedInFilled = liTargets.length;
      result.exhibitorLinkedInUpdated = exhibitorNeedsLi;
      result.status = !mine.length ? "No uploaded contacts" : apply ? "Updated" : "Preview";
    } catch (e) {
      result.status = "Failed";
      result.error = (e as Error).message;
      log(`${ex.companyName}: FAILED — ${result.error}`);
    }
    if (apply) progress[ex.id] = { ...result, at: new Date().toISOString() };
    if (apply) fs.writeFileSync(progressPath, JSON.stringify(progress, null, 1));
    if (mine.length || result.exhibitorLinkedInUpdated) log(`${ex.companyName}: ${mine.length} contacts; mobile +${result.mobileFilled} (${p?.phone ?? "none"}); company LinkedIn +${result.linkedInFilled}${result.exhibitorLinkedInUpdated ? " (+ company record)" : ""} — ${result.status}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
