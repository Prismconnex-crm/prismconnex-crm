/**
 * Free contact & email discovery from exhibitors' own public websites
 * (lib/contact-discovery/). No paid APIs, no Prospeo. Writes reports only —
 * nothing goes into the database from this script.
 *
 *   npm run contacts:discover -- --as=<admin email> --limit=5
 *   npm run contacts:discover -- --as=<admin email> --only=<exhibitorId,...>
 *   npm run contacts:discover -- --as=<admin email> --report
 *   npm run contacts:discover -- --as=<admin email> --import [--only=<exhibitorId,...>]
 *
 * --import writes the reviewed results (state.json) into the CRM through
 * lib/contact-discovery/import.ts: people → ExhibitorContact (source
 * "website"), company mailboxes → ExhibitorCompanyEmail. No web requests.
 *
 * Pending exhibitors: a valid company website, no contacts in the CRM yet
 * (no manual list, no imported rows), not done yet in this discovery's state.
 * --include-existing also takes companies that have contacts (the site may
 * publish an email they lack; the report says what an import would add).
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
import { discoverSite, type SiteDiscovery } from "@/lib/contact-discovery/crawl";
import { compareWithCrm, type ComparedPerson } from "@/lib/contact-discovery/compare";
import { importCompany, type DiscoveryStore } from "@/lib/contact-discovery/import";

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
  return {
    event: args.get("event") ?? ALLOWED_BATCH_EVENTS[0],
    as: args.get("as"),
    limit,
    only: args.get("only")?.split(",").map((s) => s.trim()).filter(Boolean),
    report: args.has("report"),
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
    if (o.site.phones.length || o.directoryPhone) lines.push(`Business phones: ${[...o.site.phones.map((p) => `${p.phone} (${p.sourceUrl})`), ...(o.directoryPhone ? [`${o.directoryPhone} (BETT directory)`] : [])].join(", ")}`);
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!(ALLOWED_BATCH_EVENTS as readonly string[]).includes(options.event)) throw new Error(`Event ${options.event} is not enabled.`);
  const admin = await requireAdmin(options.as);
  const dir = path.join(process.cwd(), "reports", "contact-discovery", options.event);
  await mkdir(dir, { recursive: true });
  const stateFile = path.join(dir, "state.json");
  let state: State = { version: 1, eventSlug: options.event, companies: {} };
  try {
    state = JSON.parse(await readFile(stateFile, "utf8")) as State;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const save = async () => {
    await writeFile(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
    await rename(`${stateFile}.tmp`, stateFile);
  };
  if (options.report) {
    await writeReports(dir, state);
    console.log(`Reports: ${dir}`);
    return;
  }

  if (options.import) {
    const targets = Object.values(state.companies).filter((o) => !options.only || options.only.includes(o.exhibitorId));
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
          entityId: options.event,
          action: `IMPORT created=${totals.created} withEmail=${totals.withEmail} needsEnrichment=${totals.needsEnrichment} preserved=${totals.preserved} companyEmails=${totals.companyEmails}`,
        },
      });
    }
    console.log(`Imported ${totals.created} contacts (${totals.withEmail} with a published email, ${totals.needsEnrichment} flagged for enrichment), ${totals.companyEmails} company emails; preserved ${totals.preserved} existing; filled ${totals.filled}.`);
    return;
  }

  const exhibitors = await prisma.eventExhibitor.findMany({
    where: { eventSlug: options.event, ...(options.only ? { id: { in: options.only } } : {}) },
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
  const queue = pending.slice(0, options.limit ?? pending.length);
  console.log(`Contact discovery · ${options.event} · as ${admin} · ${pending.length} pending, running ${queue.length}`);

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
  }
  await writeReports(dir, state);
  console.log(`Reports: ${dir}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
