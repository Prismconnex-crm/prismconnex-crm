/**
 * Prospeo batch for an event's exhibitors (lib/prospeo/batch.ts). BETT 2027
 * is the only allowed event so far.
 *
 *   npm run prospeo:batch -- --as=<admin email>                       # plan: free, no Prospeo calls
 *   npm run prospeo:batch -- --as=<email> --mode=search --max-credits=25 [--limit=5] [--min-balance=100]
 *   npm run prospeo:batch -- --as=<email> --mode=import [--only=id,id] [--exclude=id,id]
 *   npm run prospeo:batch -- --as=<email> --mode=report                # rebuild reports from saved state
 *
 * --as must be a user with the ADMIN role (and listed in PROSPEO_ADMIN_EMAILS
 * when that is set). --event defaults to BETT 2027.
 *
 * - plan    reads the database only. Lists eligible and skipped exhibitors and
 *           the most credits a search could cost.
 * - search  SPENDS CREDITS: Search Person, one page (≤25 people) per company,
 *           never more than --max-credits (required) and never below
 *           --min-balance. Reads the balance first and last (free endpoint).
 *           Results are saved to the state file for review, not to the CRM.
 *           Resumable: re-running continues with the companies not yet done.
 * - revalidate  no Prospeo calls. Re-applies the company check to saved
 *           results (after the matching rules change) and drops failures.
 * - import  no Prospeo calls. Writes reviewed results into ExhibitorContact
 *           (duplicate-safe; existing data is never blanked or overwritten
 *           with empty values). Emails and mobiles are never stored.
 *
 * Output: reports/prospeo/<event>/ — state.json (resume), summary.md,
 * exhibitors.csv (every exhibitor with its status/skip reason), contacts.csv
 * (people found, for review).
 */
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { prisma } from "@/lib/db/prisma";
import { hasImportedContactList } from "@/lib/companies/company-contacts";
import {
  ALLOWED_BATCH_EVENTS,
  emptyState,
  planBatch,
  runImport,
  revalidateState,
  runSearch,
  SKIP_REASON_TEXT,
  type BatchExhibitor,
  type BatchPlan,
  type BatchState,
  type ImportSummary,
  type SearchSummary,
  type SkipReason,
} from "@/lib/prospeo/batch";
import { PROSPEO_SOURCE, type ContactStore } from "@/lib/prospeo/service";
import { assertProspeoAdmin } from "@/lib/prospeo/access";

type Mode = "plan" | "search" | "revalidate" | "import" | "report";

function parseArgs(argv: string[]) {
  const args = new Map<string, string>();
  for (const raw of argv) {
    const match = raw.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (!match) throw new Error(`Unrecognised argument: ${raw}`);
    args.set(match[1], match[2] ?? "true");
  }
  const int = (name: string) => {
    const value = args.get(name);
    if (value === undefined) return undefined;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a whole number`);
    return n;
  };
  const list = (name: string) => {
    const value = args.get(name);
    return value ? new Set(value.split(",").map((v) => v.trim()).filter(Boolean)) : undefined;
  };
  const mode = (args.get("mode") ?? "plan") as Mode;
  if (!["plan", "search", "revalidate", "import", "report"].includes(mode)) throw new Error(`--mode must be plan, search, revalidate, import or report`);
  return {
    mode,
    event: args.get("event") ?? ALLOWED_BATCH_EVENTS[0],
    as: args.get("as"),
    maxCredits: int("max-credits"),
    minBalance: int("min-balance") ?? 0,
    limit: int("limit"),
    maxAttempts: int("max-attempts") ?? 3,
    only: list("only"),
    exclude: list("exclude"),
  };
}

const csvCell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const csv = (rows: unknown[][]) => rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";

async function loadState(file: string, event: string): Promise<BatchState> {
  try {
    const state = JSON.parse(await readFile(file, "utf8")) as BatchState;
    if (state.version !== 1 || state.eventSlug !== event) throw new Error(`${file} is not a state file for ${event}`);
    return state;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState(event);
    throw error;
  }
}

/** Write via a temp file and rename, so an interrupted run never leaves half a state file. */
async function saveJson(file: string, value: unknown) {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, file);
}

async function requireAdmin(email: string | undefined) {
  if (!email) throw new Error("Pass --as=<email> of an ADMIN user.");
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true, email: true, memberships: { select: { workspaceId: true, role: true }, orderBy: { createdAt: "asc" } } },
  });
  const admin = user?.memberships.find((membership) => membership.role === "ADMIN");
  if (!user || !admin) throw new Error(`${email} is not an ADMIN in any workspace; the Prospeo batch is ADMIN-only.`);
  assertProspeoAdmin({ email: user.email, role: admin.role });
  return { userId: user.id, email: user.email, workspaceId: admin.workspaceId };
}

async function loadExhibitors(event: string): Promise<BatchExhibitor[]> {
  return prisma.eventExhibitor.findMany({
    where: { eventSlug: event },
    select: { id: true, companyName: true, websiteUrl: true, companyLinkedInUrl: true },
    orderBy: { companyName: "asc" },
  });
}

async function exhibitorIdsWithContacts(ids: string[]): Promise<Set<string>> {
  const rows = await prisma.exhibitorContact.findMany({
    where: { exhibitorId: { in: ids } },
    select: { exhibitorId: true },
    distinct: ["exhibitorId"],
  });
  return new Set(rows.map((row) => row.exhibitorId));
}

function summaryMarkdown(input: {
  event: string;
  plan: BatchPlan;
  state: BatchState;
  search?: SearchSummary;
  imported?: ImportSummary;
}) {
  const { plan, state } = input;
  const outcomes = Object.values(state.companies);
  const count = (status: string) => outcomes.filter((o) => o.status === status).length;
  const lines = [
    `# Prospeo batch — ${input.event}`,
    "",
    `Generated ${new Date().toISOString()}`,
    "",
    "## Plan",
    "",
    `| | Exhibitors |`,
    `|---|---|`,
    `| Total at the event | ${plan.totalExhibitors} |`,
    `| **Eligible to search now** | **${plan.targets.length}** |`,
    ...(Object.keys(SKIP_REASON_TEXT) as SkipReason[])
      .filter((reason) => plan.skippedByReason[reason] > 0)
      .map((reason) => `| Skipped — ${SKIP_REASON_TEXT[reason]} | ${plan.skippedByReason[reason]} |`),
    "",
    `Estimated search credits: at most **${plan.maxCredits}** (1 page of ≤25 people per company; a page with no people, or a repeat within 30 days, is free). Email/mobile reveals: none (0 credits).`,
    "",
    "## Progress so far",
    "",
    `Searched, awaiting review/import: ${count("searched")} · imported: ${count("imported")} · failed (retried next run): ${count("failed")}`,
    `People found for these companies: ${outcomes.reduce((n, o) => n + o.matched.length, 0)} · results from other companies (dropped): ${outcomes.reduce((n, o) => n + o.otherCompany, 0)}`,
    `Credits counted across all runs: ${outcomes.reduce((n, o) => n + o.creditsUsed, 0)}`,
  ];
  const unmatched = outcomes.filter((o) => o.status !== "failed" && o.matched.length === 0);
  if (unmatched.length) {
    lines.push("", "## Unmatched companies (no people on their domain)", "", ...unmatched.map((o) => `- ${o.companyName} (${o.domain})${o.otherCompany ? ` — ${o.otherCompany} results belonged to other companies` : ""}`));
  }
  const failed = outcomes.filter((o) => o.status === "failed");
  if (failed.length) {
    lines.push("", "## Errors", "", ...failed.map((o) => `- ${o.companyName} (${o.domain}): ${o.error?.code} — ${o.error?.message} (attempt ${o.attempts})`));
  }
  if (input.search) {
    const s = input.search;
    lines.push(
      "",
      "## This search run",
      "",
      `Stopped: ${s.stop}${s.stopDetail ? ` — ${s.stopDetail}` : ""}`,
      `Balance before: ${s.balanceBefore.remainingCredits} (${s.balanceBefore.currentPlan ?? "plan unknown"}) · after: ${s.balanceAfter?.remainingCredits ?? "unknown"}`,
      `Credits used — by balance: ${s.creditsUsedByBalance ?? "unknown"} · counted: ${s.creditsUsedCounted}`,
      `Searched ${s.searched} (with people ${s.withPeople}, none ${s.noPeople}) · failed ${s.failed} · people matched ${s.peopleMatched}`
    );
  }
  if (input.imported) {
    const i = input.imported;
    lines.push(
      "",
      "## This import run",
      "",
      `Companies written: ${i.companies} · new contacts: ${i.imported} · updated: ${i.updated} · unchanged: ${i.unchanged} · duplicates skipped: ${i.duplicates}`,
      `Rejected by the company re-check: ${i.rejected} · companies no longer eligible: ${i.noLongerEligible}`,
      ...i.errors.map((e) => `- Error: ${e.companyName}: ${e.message}`)
    );
  }
  return lines.join("\n") + "\n";
}

async function writeReports(dir: string, event: string, plan: BatchPlan, state: BatchState, extra: { search?: SearchSummary; imported?: ImportSummary } = {}) {
  const eligible = new Set(plan.targets.map((t) => t.exhibitorId));
  const skipped = new Map(plan.skipped.map((s) => [s.exhibitorId, s]));
  const exhibitorRows: unknown[][] = [["exhibitorId", "company", "domain", "status", "reason", "peopleFound", "totalOnProspeo", "credits", "error"]];
  for (const target of plan.targets) {
    exhibitorRows.push([target.exhibitorId, target.companyName, target.domain, "eligible", "", "", "", "", ""]);
  }
  for (const s of plan.skipped) {
    const o = state.companies[s.exhibitorId];
    exhibitorRows.push([
      s.exhibitorId,
      s.companyName,
      s.domain,
      o ? o.status : "skipped",
      SKIP_REASON_TEXT[s.reason],
      o?.matched.length ?? "",
      o?.totalCount ?? "",
      o?.creditsUsed ?? "",
      o?.error ? `${o.error.code}: ${o.error.message}` : "",
    ]);
  }
  for (const o of Object.values(state.companies)) {
    if (!eligible.has(o.exhibitorId) && !skipped.has(o.exhibitorId)) {
      exhibitorRows.push([o.exhibitorId, o.companyName, o.domain, o.status, "no longer at the event", o.matched.length, o.totalCount, o.creditsUsed, ""]);
    }
  }
  const contactRows: unknown[][] = [["exhibitorId", "exhibitor", "status", "fullName", "jobTitle", "personLinkedInUrl", "company", "companyDomain", "country", "emailStatus", "mobileStatus", "prospeoPersonId"]];
  for (const o of Object.values(state.companies)) {
    for (const c of o.matched) {
      contactRows.push([o.exhibitorId, o.companyName, o.status, c.fullName, c.jobTitle, c.personLinkedInUrl, c.companyName, c.companyDomain, c.country, c.emailStatus, c.mobileStatus, c.externalId]);
    }
  }
  await writeFile(path.join(dir, "exhibitors.csv"), csv(exhibitorRows));
  await writeFile(path.join(dir, "contacts.csv"), csv(contactRows));
  await writeFile(path.join(dir, "summary.md"), summaryMarkdown({ event, plan, state, ...extra }));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!(ALLOWED_BATCH_EVENTS as readonly string[]).includes(options.event)) {
    throw new Error(`Event ${options.event} is not enabled for the Prospeo batch (allowed: ${ALLOWED_BATCH_EVENTS.join(", ")}).`);
  }
  const admin = await requireAdmin(options.as);

  const dir = path.join(process.cwd(), "reports", "prospeo", options.event);
  await mkdir(dir, { recursive: true });
  const stateFile = path.join(dir, "state.json");
  const state = await loadState(stateFile, options.event);
  const saveState = (next: BatchState) => saveJson(stateFile, next);

  const exhibitors = await loadExhibitors(options.event);
  const withContacts = await exhibitorIdsWithContacts(exhibitors.map((e) => e.id));
  const plan = planBatch(options.event, exhibitors, {
    hasContactList: (domain, name) => hasImportedContactList(domain, name),
    exhibitorIdsWithContacts: withContacts,
    state,
    maxAttempts: options.maxAttempts,
  });

  console.log(`Prospeo batch · ${options.event} · mode=${options.mode} · as ${admin.email}`);
  console.log(`Exhibitors: ${plan.totalExhibitors} · eligible: ${plan.targets.length} · skipped: ${plan.skipped.length}`);
  for (const reason of Object.keys(SKIP_REASON_TEXT) as SkipReason[]) {
    if (plan.skippedByReason[reason]) console.log(`  skipped ${String(plan.skippedByReason[reason]).padStart(4)} · ${SKIP_REASON_TEXT[reason]}`);
  }
  console.log(`Estimated credits: at most ${plan.maxCredits} search credits; 0 for emails/mobiles (never revealed).`);

  if (options.mode === "plan" || options.mode === "report") {
    await writeReports(dir, options.event, plan, state);
    console.log(`Reports: ${dir}`);
    return;
  }

  if (options.mode === "revalidate") {
    // No Prospeo calls: re-apply the current company check to saved results.
    const results = revalidateState(state);
    await saveState(state);
    for (const r of results) console.log(`${r.companyName}: kept ${r.kept}, rejected ${r.rejected}`);
    await writeReports(dir, options.event, plan, state);
    return;
  }

  if (options.mode === "search") {
    const apiKey = process.env.PROSPEO_API_KEY;
    if (!apiKey) throw new Error("PROSPEO_API_KEY is not set in the environment (.env).");
    if (!options.maxCredits) throw new Error("--mode=search needs --max-credits=N: the most credits this run may spend.");
    const total = Math.min(plan.targets.length, options.limit ?? plan.targets.length);
    const search = await runSearch(plan.targets, state, {
      apiKey,
      maxCredits: options.maxCredits,
      minBalance: options.minBalance,
      limit: options.limit,
      saveState,
      onProgress: ({ index, outcome, creditsSpent }) => {
        const result =
          outcome.status === "failed"
            ? `FAILED ${outcome.error?.code}`
            : `${outcome.matched.length} people${outcome.otherCompany ? `, ${outcome.otherCompany} other-company` : ""}${outcome.free ? " (free repeat)" : ""}`;
        console.log(`[${index}/${total}] ${outcome.companyName} (${outcome.domain}): ${result} · credits ${creditsSpent}`);
      },
    });
    await prisma.auditLog.create({
      data: {
        workspaceId: admin.workspaceId,
        userId: admin.userId,
        entity: "ProspeoBatch",
        entityId: options.event,
        action: `SEARCH searched=${search.searched} failed=${search.failed} credits=${search.creditsUsedByBalance ?? search.creditsUsedCounted} stop=${search.stop}`,
      },
    });
    await writeReports(dir, options.event, plan, state, { search });
    console.log(`Stopped: ${search.stop}${search.stopDetail ? ` — ${search.stopDetail}` : ""}`);
    console.log(`Credits used: ${search.creditsUsedByBalance ?? "?"} by balance, ${search.creditsUsedCounted} counted · balance now ${search.balanceAfter?.remainingCredits ?? "unknown"}`);
    console.log(`Review ${path.join(dir, "contacts.csv")}, then run --mode=import.`);
    return;
  }

  // import
  const imported = await runImport(state, {
    db: prisma as unknown as ContactStore,
    saveState,
    only: options.only,
    exclude: options.exclude,
    // A company that gained a contact list or contacts from another source
    // since it was searched is left alone.
    stillEligible: async (outcome) => {
      if (hasImportedContactList(outcome.domain, outcome.companyName)) return false;
      const other = await prisma.exhibitorContact.count({ where: { exhibitorId: outcome.exhibitorId, NOT: { source: PROSPEO_SOURCE } } });
      return other === 0;
    },
    onProgress: ({ index, total, outcome }) =>
      console.log(`[${index}/${total}] ${outcome.companyName}: ${outcome.import ? `+${outcome.import.imported} new, ${outcome.import.updated} updated, ${outcome.import.duplicates} duplicates` : "left alone"}`),
  });
  await prisma.auditLog.create({
    data: {
      workspaceId: admin.workspaceId,
      userId: admin.userId,
      entity: "ProspeoBatch",
      entityId: options.event,
      action: `IMPORT companies=${imported.companies} new=${imported.imported} updated=${imported.updated} duplicates=${imported.duplicates}`,
    },
  });
  await writeReports(dir, options.event, plan, state, { imported });
  console.log(`Imported ${imported.imported} new contacts for ${imported.companies} companies (updated ${imported.updated}, duplicates skipped ${imported.duplicates}, errors ${imported.errors.length}).`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
