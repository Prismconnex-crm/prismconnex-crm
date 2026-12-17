/**
 * Free contact & email discovery from exhibitors' own public websites
 * (lib/website-discovery/). No paid APIs, no Prospeo. Writes reports only —
 * nothing goes into the database from this script.
 *
 *   npm run contacts:discover-website -- --as=<admin email> --limit=5
 *   npm run contacts:discover-website -- --as=<admin email> --only=<exhibitorId,...>
 *   npm run contacts:discover-website -- --as=<admin email> --report
 *   npm run contacts:discover-website -- --as=<admin email> --import [--only=<exhibitorId,...>]
 *
 * --import writes the reviewed results (state.json) into the CRM through
 * lib/website-discovery/import.ts: people → ExhibitorContact (source
 * "website"), company mailboxes → ExhibitorCompanyEmail. No web requests.
 *
 * Pending exhibitors: a valid company website, no contacts in the CRM yet
 * (no manual list, no imported rows), not done yet in this discovery's state.
 * --include-existing also takes companies that have contacts (the site may
 * publish an email they lack; the report says what an import would add).
 *
 * Batches (several events, one at a time):
 *   npm run contacts:discover-website -- --as=<admin email> --batch=batch-1 [--limit=5]
 *   npm run contacts:discover-website -- --as=<admin email> --batch=batch-1 --import
 * The batch file reports/contact-discovery/batches/<batch>.json ({ name, events })
 * names the events; they are processed in that order. Companies run in groups of
 * --group-size (default 5); after every group the event reports and the batch
 * progress report (reports/contact-discovery/batches/<batch>/progress.md) are
 * rewritten. state.json is saved after every company, so a rerun resumes.
 * --recheck re-applies the current person checks (plausiblePerson) to the saved
 * results and rewrites the reports, without crawling again; dropped entries are
 * listed in rechecked-out.csv.
 * --import first writes a JSON backup of the event's existing ExhibitorContact and
 * ExhibitorCompanyEmail rows and re-reads it to verify before writing anything.
 *
 * Output: reports/contact-discovery/<event>/ — state.json (resume), summary.md,
 * people.csv (one row per person, with source URL and CRM status),
 * company-emails.csv (generic mailboxes, phones, unattributed addresses),
 * pages.csv (every page requested and what happened, incl. robots.txt refusals).
 */
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { prisma } from "@/lib/db/prisma";
import { getCompanyContacts, hasImportedContactList, type CompanyContact } from "@/lib/companies/company-contacts";
import { ALLOWED_BATCH_EVENTS, validWebsiteDomain } from "@/lib/prospeo/batch";
import { assertProspeoAdmin } from "@/lib/prospeo/access";
import { discoverSite, type SiteDiscovery } from "@/lib/website-discovery/crawl";
import { compareWithCrm, type ComparedPerson } from "@/lib/website-discovery/compare";
import { plausiblePerson } from "@/lib/website-discovery/extract";
import { importCompany, type DiscoveryStore } from "@/lib/website-discovery/import";

type Outcome = {
  exhibitorId: string;
  companyName: string;
  websiteUrl: string;
  domain: string;
  country: string | null;
  directoryPhone: string | null;
  discoveredAt: string;
  site: Omit<SiteDiscovery, "people">;
  people: ComparedPerson[];
  existingContacts: number;
};
type State = { version: 1; eventSlug: string; companies: Record<string, Outcome> };

function parseArgs(argv: string[]) {
  const args = new Map<string, string>();
  for (const raw of argv) {
    const match = raw.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (!match) throw new Error(`Unrecognised argument: ${raw}`);
    args.set(match[1], match[2] ?? "true");
  }
  const limit = args.has("limit") ? Number(args.get("limit")) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new Error("--limit must be a whole number ≥ 1");
  const groupSize = args.has("group-size") ? Number(args.get("group-size")) : 5;
  if (!Number.isInteger(groupSize) || groupSize < 1) throw new Error("--group-size must be a whole number ≥ 1");
  return {
    event: args.get("event"),
    batch: args.get("batch"),
    groupSize,
    as: args.get("as"),
    limit,
    only: args.get("only")?.split(",").map((s) => s.trim()).filter(Boolean),
    report: args.has("report"),
    recheck: args.has("recheck"),
    import: args.has("import"),
    includeExisting: args.has("include-existing"),
    maxPages: args.has("max-pages") ? Number(args.get("max-pages")) : 8,
  };
}

const csvCell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : Array.isArray(value) ? value.join("; ") : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const csv = (rows: unknown[][]) => rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";

async function requireAdmin(email: string | undefined) {
  if (!email) throw new Error("Pass --as=<email> of an ADMIN user.");
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { email: true, memberships: { select: { role: true } } },
  });
  const admin = user?.memberships.find((membership) => membership.role === "ADMIN");
  if (!user || !admin) throw new Error(`${email} is not an ADMIN in any workspace; contact discovery is ADMIN-only.`);
  assertProspeoAdmin({ email: user.email, role: admin.role });
  return user.email;
}

/** What the People tab shows today for the exhibitor (same merge as lib/exhibitors/profile.ts). */
async function existingContacts(exhibitor: {
  id: string;
  websiteUrl: string | null;
  companyName: string;
  firstName: string | null;
  lastName: string | null;
  designation: string | null;
  email: string | null;
  phone: string | null;
  country: string | null;
  personLinkedInUrl: string | null;
  companyLinkedInUrl: string | null;
}): Promise<CompanyContact[]> {
  const rows = await prisma.exhibitorContact.findMany({ where: { exhibitorId: exhibitor.id } });
  const imported: CompanyContact[] = rows.map((row) => ({
    fullName: row.fullName,
    company: row.companyName,
    jobTitle: row.jobTitle,
    email: row.email,
    mobile: row.mobile,
    country: row.country,
    personLinkedInUrl: row.personLinkedInUrl,
    companyLinkedInUrl: row.companyLinkedInUrl,
  }));
  const host = exhibitor.websiteUrl?.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/[/?#].*$/, "").toLowerCase() || null;
  const merged = getCompanyContacts(host, exhibitor, imported) ?? [];
  const directoryName = [exhibitor.firstName, exhibitor.lastName].filter(Boolean).join(" ").trim();
  if (merged.length === 0 && directoryName) {
    merged.push({
      fullName: directoryName,
      company: exhibitor.companyName,
      jobTitle: exhibitor.designation,
      email: exhibitor.email,
      mobile: null,
      country: exhibitor.country,
      personLinkedInUrl: exhibitor.personLinkedInUrl,
      companyLinkedInUrl: exhibitor.companyLinkedInUrl,
    });
  }
  return merged;
}

function summary(state: State, event: string): string {
  const outcomes = Object.values(state.companies);
  const people = outcomes.flatMap((o) => o.people.map((p) => ({ ...p, company: o.companyName })));
  const withEmail = people.filter((p) => p.email);
  const lines = [
    `# Contact discovery — ${event}`,
    "",
    `Generated ${new Date().toISOString()}. Free sources only (companies' own websites); robots.txt obeyed; no email is guessed.`,
    "",
    `Companies: ${outcomes.length} · people found: ${people.length} · with a published personal email: ${withEmail.length} · **missing email (flag for enrichment): ${people.length - withEmail.length}**`,
    `Company (generic) emails: ${outcomes.reduce((n, o) => n + o.site.genericEmails.length, 0)} · unattributed personal emails: ${outcomes.reduce((n, o) => n + o.site.unattributedEmails.length, 0)} · phones: ${outcomes.reduce((n, o) => n + o.site.phones.length, 0)}`,
    "",
  ];
  for (const o of outcomes) {
    const okPages = o.site.pages.filter((p) => p.outcome === "ok").length;
    const blocked = o.site.pages.filter((p) => p.outcome === "robots-disallowed").length;
    lines.push(
      `## ${o.companyName} (${o.domain})`,
      "",
      `Pages read: ${okPages}${blocked ? ` · refused by robots.txt: ${blocked}` : ""}${o.site.redirectedTo ? ` · ⚠ redirects to ${o.site.redirectedTo}` : ""}${o.site.error ? ` · error: ${o.site.error}` : ""} · existing CRM contacts: ${o.existingContacts}`,
      ""
    );
    if (o.people.length) {
      lines.push("| Name | Title | Email | LinkedIn | CRM | Source |", "|---|---|---|---|---|---|");
      for (const p of o.people) {
        lines.push(`| ${p.fullName} | ${p.jobTitle ?? "—"} | ${p.email ?? "**missing**"} | ${p.linkedInUrl ? "yes" : "—"} | ${p.crmStatus}${p.fills.length ? ` (${p.fills.join(", ")})` : ""} | ${p.sourceUrl} |`);
      }
      lines.push("");
    } else {
      lines.push("No named people published on the pages read.", "");
    }
    if (o.site.genericEmails.length) lines.push(`Company emails: ${o.site.genericEmails.map((e) => `${e.email} (${e.sourceUrl})`).join(", ")}`);
    if (o.site.unattributedEmails.length) lines.push(`Personal emails with no matching name on the page (not imported): ${o.site.unattributedEmails.map((e) => `${e.email} (${e.sourceUrl})`).join(", ")}`);
    if (o.site.phones.length || o.directoryPhone) lines.push(`Business phones: ${[...o.site.phones.map((p) => `${p.phone} (${p.sourceUrl})`), ...(o.directoryPhone ? [`${o.directoryPhone} (show directory)`] : [])].join(", ")}`);
    if (o.site.protectedEmails) lines.push(`Addresses hidden by an email-protection script (left alone): ${o.site.protectedEmails}`);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

async function writeReports(dir: string, state: State) {
  const outcomes = Object.values(state.companies);
  await writeFile(
    path.join(dir, "people.csv"),
    csv([
      ["exhibitorId", "exhibitor", "fullName", "jobTitle", "company", "email", "emailType", "needsEnrichment", "linkedInUrl", "country", "businessPhone", "sourceUrl", "evidence", "crmStatus", "crmMatch", "fills"],
      ...outcomes.flatMap((o) =>
        o.people.map((p) => [
          o.exhibitorId, o.companyName, p.fullName, p.jobTitle, o.companyName, p.email, p.email ? "personal" : "", p.email ? "no" : "yes",
          p.linkedInUrl, o.country, o.site.phones[0]?.phone ?? o.directoryPhone, p.sourceUrl, p.evidence, p.crmStatus, p.crmMatch, p.fills,
        ])
      ),
    ])
  );
  await writeFile(
    path.join(dir, "company-emails.csv"),
    csv([
      ["exhibitorId", "exhibitor", "kind", "value", "sourceUrl"],
      ...outcomes.flatMap((o) => [
        ...o.site.genericEmails.map((e) => [o.exhibitorId, o.companyName, "generic email", e.email, e.sourceUrl]),
        ...o.site.unattributedEmails.map((e) => [o.exhibitorId, o.companyName, "personal email, no matching name", e.email, e.sourceUrl]),
        ...o.site.phones.map((p) => [o.exhibitorId, o.companyName, "phone", p.phone, p.sourceUrl]),
      ]),
    ])
  );
  await writeFile(
    path.join(dir, "pages.csv"),
    csv([["exhibitorId", "exhibitor", "url", "status", "outcome", "note"], ...outcomes.flatMap((o) => o.site.pages.map((p) => [o.exhibitorId, o.companyName, p.url, p.status, p.outcome, p.note]))])
  );
  await writeFile(path.join(dir, "summary.md"), summary(state, state.eventSlug));
}

type Options = ReturnType<typeof parseArgs>;
type Batch = { name: string; events: string[] };
type EventProgress = {
  eventSlug: string;
  totalExhibitors: number;
  eligible: number;
  processed: number;
  people: number;
  withEmail: number;
  companyEmails: number;
  errors: number;
  updatedAt: string;
};

const batchDir = () => path.join(process.cwd(), "reports", "contact-discovery", "batches");

async function loadBatch(name: string): Promise<Batch> {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error("--batch must be lower-case letters, digits and dashes");
  const batch = JSON.parse(await readFile(path.join(batchDir(), `${name}.json`), "utf8")) as Batch;
  if (!Array.isArray(batch.events) || batch.events.length === 0) throw new Error(`Batch ${name} lists no events`);
  return batch;
}

async function writeBatchProgress(batch: Batch, progress: Record<string, EventProgress>) {
  const dir = path.join(batchDir(), batch.name);
  await mkdir(dir, { recursive: true });
  await writeFile(`${path.join(dir, "progress.json")}.tmp`, JSON.stringify(progress, null, 2));
  await rename(`${path.join(dir, "progress.json")}.tmp`, path.join(dir, "progress.json"));
  const rows = batch.events.map((slug) => progress[slug]).filter(Boolean);
  const lines = [
    `# Contact discovery — ${batch.name}`,
    "",
    `Updated ${new Date().toISOString()}. Free sources only (companies' own websites), robots.txt obeyed, no email guessed, no paid API. Cost: $0.`,
    "",
    "| Event | Exhibitors | Eligible | Processed | People | With email | Missing email | Company emails | Site errors |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.eventSlug} | ${r.totalExhibitors} | ${r.eligible} | ${r.processed} | ${r.people} | ${r.withEmail} | ${r.people - r.withEmail} | ${r.companyEmails} | ${r.errors} |`),
    "",
  ];
  await writeFile(path.join(dir, "progress.md"), lines.join("\n"));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const admin = await requireAdmin(options.as);
  const batch = options.batch ? await loadBatch(options.batch) : null;
  const events = options.event ? [options.event] : batch ? batch.events : [ALLOWED_BATCH_EVENTS[0]];
  const enabled = new Set<string>([...ALLOWED_BATCH_EVENTS, ...(batch?.events ?? [])]);
  for (const event of events) if (!enabled.has(event)) throw new Error(`Event ${event} is not enabled (add it to a batch file).`);
  let progress: Record<string, EventProgress> = {};
  if (batch) {
    try {
      progress = JSON.parse(await readFile(path.join(batchDir(), batch.name, "progress.json"), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  let remaining = options.limit;
  for (const event of events) {
    if (remaining !== undefined && remaining <= 0) break;
    const ran = await runEvent(event, options, admin, remaining, async (p) => {
      if (!batch) return;
      progress[event] = p;
      await writeBatchProgress(batch, progress);
    });
    if (remaining !== undefined) remaining -= ran;
  }
}

/** Backs up the event's existing discovery-relevant rows, then re-reads the file to verify it. */
async function backupBeforeImport(dir: string, exhibitorIds: string[]) {
  const exhibitorContact = await prisma.exhibitorContact.findMany({ where: { exhibitorId: { in: exhibitorIds } } });
  const exhibitorCompanyEmail = await prisma.exhibitorCompanyEmail.findMany({ where: { exhibitorId: { in: exhibitorIds } } });
  const file = path.join(dir, `backup-before-import-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(file, JSON.stringify({ takenAt: new Date().toISOString(), exhibitorIds, exhibitorContact, exhibitorCompanyEmail }, null, 2));
  const check = JSON.parse(await readFile(file, "utf8"));
  if (check.exhibitorContact?.length !== exhibitorContact.length || check.exhibitorCompanyEmail?.length !== exhibitorCompanyEmail.length) {
    throw new Error(`Backup ${file} did not verify; import aborted.`);
  }
  console.log(`Backup verified: ${file} (${exhibitorContact.length} contacts, ${exhibitorCompanyEmail.length} company emails)`);
}

/** Runs discovery, report or import for one event. Returns the companies crawled. */
async function runEvent(
  event: string,
  options: Options,
  admin: string,
  limit: number | undefined,
  onProgress: (p: EventProgress) => Promise<void>
): Promise<number> {
  const dir = path.join(process.cwd(), "reports", "contact-discovery", event);
  await mkdir(dir, { recursive: true });
  const stateFile = path.join(dir, "state.json");
  let state: State = { version: 1, eventSlug: event, companies: {} };
  try {
    state = JSON.parse(await readFile(stateFile, "utf8")) as State;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const save = async () => {
    await writeFile(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
    await rename(`${stateFile}.tmp`, stateFile);
  };
  if (options.recheck) {
    const dropped: unknown[][] = [["exhibitorId", "exhibitor", "fullName", "jobTitle", "email", "sourceUrl"]];
    for (const o of Object.values(state.companies)) {
      const kept: ComparedPerson[] = [];
      for (const person of o.people) {
        const checked = plausiblePerson(person, o.companyName);
        if (checked) kept.push(checked);
        else dropped.push([o.exhibitorId, o.companyName, person.fullName, person.jobTitle, person.email, person.sourceUrl]);
      }
      o.people = kept;
    }
    await save();
    await writeFile(path.join(dir, "rechecked-out.csv"), csv(dropped));
    await writeReports(dir, state);
    console.log(`${event}: recheck dropped ${dropped.length - 1} entries (rechecked-out.csv)`);
    return 0;
  }
  if (options.report) {
    await writeReports(dir, state);
    console.log(`Reports: ${dir}`);
    return 0;
  }

  if (options.import) {
    const targets = Object.values(state.companies).filter((o) => !options.only || options.only.includes(o.exhibitorId));
    if (targets.length === 0) {
      console.log(`${event}: nothing discovered yet, nothing to import`);
      return 0;
    }
    console.log(`Import · ${event} · ${targets.length} companies`);
    await backupBeforeImport(dir, targets.map((o) => o.exhibitorId));
    const totals = { created: 0, withEmail: 0, needsEnrichment: 0, preserved: 0, filled: 0, companyEmails: 0 };
    for (const o of targets) {
      const exhibitor = await prisma.eventExhibitor.findUnique({ where: { id: o.exhibitorId } });
      if (!exhibitor) {
        console.log(`${o.companyName}: exhibitor no longer exists, skipped`);
        continue;
      }
      // Everything the People tab shows today (manual list, show directory,
      // imported rows), so nobody already there is added again.
      const otherContacts = await existingContacts(exhibitor);
      const result = await importCompany(prisma as unknown as DiscoveryStore, {
        exhibitorId: o.exhibitorId,
        companyName: o.companyName,
        people: o.people,
        genericEmails: o.site.genericEmails,
        otherContacts,
      });
      totals.created += result.created;
      totals.withEmail += result.withEmail;
      totals.needsEnrichment += result.needsEnrichment;
      totals.preserved += result.preserved.length;
      totals.filled += result.filled;
      totals.companyEmails += result.companyEmails;
      console.log(
        `${o.companyName}: +${result.created} contacts (${result.withEmail} with email, ${result.needsEnrichment} flagged for enrichment), ` +
          `${result.companyEmails} company emails, preserved ${result.preserved.length}${result.preserved.length ? ` [${result.preserved.map((p) => `${p.fullName} = ${p.matchedBy}`).join("; ")}]` : ""}`
      );
    }
    const adminUser = await prisma.user.findUnique({ where: { email: admin }, select: { id: true, memberships: { select: { workspaceId: true, role: true } } } });
    const workspaceId = adminUser?.memberships.find((m) => m.role === "ADMIN")?.workspaceId;
    if (adminUser && workspaceId) {
      await prisma.auditLog.create({
        data: {
          workspaceId,
          userId: adminUser.id,
          entity: "ContactDiscovery",
          entityId: event,
          action: `IMPORT created=${totals.created} withEmail=${totals.withEmail} needsEnrichment=${totals.needsEnrichment} preserved=${totals.preserved} companyEmails=${totals.companyEmails}`,
        },
      });
    }
    console.log(`Imported ${totals.created} contacts (${totals.withEmail} with a published email, ${totals.needsEnrichment} flagged for enrichment), ${totals.companyEmails} company emails; preserved ${totals.preserved} existing; filled ${totals.filled}.`);
    return 0;
  }

  const exhibitors = await prisma.eventExhibitor.findMany({
    where: { eventSlug: event, ...(options.only ? { id: { in: options.only } } : {}) },
    orderBy: { companyName: "asc" },
  });
  const withRows = new Set(
    (await prisma.exhibitorContact.findMany({ where: { exhibitorId: { in: exhibitors.map((e) => e.id) } }, select: { exhibitorId: true }, distinct: ["exhibitorId"] })).map(
      (row) => row.exhibitorId
    )
  );
  const hasContacts = (e: (typeof exhibitors)[number]) => {
    const domain = validWebsiteDomain(e.websiteUrl, e.companyName)!;
    const host = e.websiteUrl!.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/[/?#].*$/, "").toLowerCase();
    return withRows.has(e.id) || hasImportedContactList(domain, e.companyName) || hasImportedContactList(host, e.companyName);
  };
  const pending = exhibitors.filter(
    (e) => validWebsiteDomain(e.websiteUrl, e.companyName) && !state.companies[e.id] && (options.includeExisting || options.only || !hasContacts(e))
  );
  const queue = pending.slice(0, limit ?? pending.length);
  const eligible = exhibitors.filter((e) => validWebsiteDomain(e.websiteUrl, e.companyName) && (options.includeExisting || options.only || state.companies[e.id] || !hasContacts(e))).length;
  const progress = (): EventProgress => {
    const outcomes = Object.values(state.companies);
    const people = outcomes.flatMap((o) => o.people);
    return {
      eventSlug: event,
      totalExhibitors: exhibitors.length,
      eligible,
      processed: outcomes.length,
      people: people.length,
      withEmail: people.filter((p) => p.email).length,
      companyEmails: outcomes.reduce((n, o) => n + o.site.genericEmails.length, 0),
      errors: outcomes.filter((o) => o.site.error).length,
      updatedAt: new Date().toISOString(),
    };
  };
  console.log(`Contact discovery · ${event} · as ${admin} · ${pending.length} pending, running ${queue.length}`);

  for (let index = 0; index < queue.length; index += 1) {
    const exhibitor = queue[index];
    const domain = validWebsiteDomain(exhibitor.websiteUrl, exhibitor.companyName)!;
    const site = await discoverSite(exhibitor.websiteUrl!, domain, { maxPages: options.maxPages, companyName: exhibitor.companyName });
    const existing = await existingContacts(exhibitor);
    const { people, ...rest } = site;
    state.companies[exhibitor.id] = {
      exhibitorId: exhibitor.id,
      companyName: exhibitor.companyName,
      websiteUrl: exhibitor.websiteUrl!,
      domain,
      country: exhibitor.country,
      directoryPhone: exhibitor.phone,
      discoveredAt: new Date().toISOString(),
      site: rest,
      people: compareWithCrm(people, existing),
      existingContacts: existing.length,
    };
    await save();
    const o = state.companies[exhibitor.id];
    console.log(
      `[${index + 1}/${queue.length}] ${exhibitor.companyName} (${domain}): ${o.site.pages.filter((p) => p.outcome === "ok").length} pages · ` +
        `${o.people.length} people (${o.people.filter((p) => p.email).length} with email) · ${o.site.genericEmails.length} company emails` +
        `${o.site.error ? ` · error: ${o.site.error}` : ""}`
    );
    if ((index + 1) % options.groupSize === 0 || index === queue.length - 1) {
      await writeReports(dir, state);
      await onProgress(progress());
    }
  }
  await writeReports(dir, state);
  await onProgress(progress());
  console.log(`Reports: ${dir}`);
  return queue.length;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
