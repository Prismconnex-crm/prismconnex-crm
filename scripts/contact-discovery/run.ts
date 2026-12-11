/**
 * Free contact discovery for the exhibitors of six events → People tabs.
 *
 *   npm run contacts:discover                      dry run: research + duplicate check + reports, NO database writes
 *   npm run contacts:discover -- --limit=10        smoke run (stop after 10 newly researched companies)
 *   npm run contacts:discover -- --events=adf-congres-paris-2026-11-24
 *   npm run contacts:discover -- --report          rebuild the workbook/CSVs from saved progress only
 *   npm run contacts:discover -- --apply           import eligible contacts (refused on a non-local DB unless
 *                                                  CONTACT_DISCOVERY_ALLOW_SHARED_DB=I_HAVE_A_BACKUP; a JSON
 *                                                  backup of ExhibitorContact is written first)
 *   npm run contacts:discover -- --rollback --confirm   delete exactly the rows listed in the import ledger
 *
 * Free sources only: the companies' own websites, Companies House public pages, Wikidata SPARQL.
 * Never touches Prospeo (no import of lib/prospeo/client or service). Never guesses an email.
 * Progress, ledger, backups and reports live in reports/contact-discovery/ (git-ignored).
 */
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db/prisma";
import { crawlCompanySite, defaultFetchPage } from "@/lib/contact-discovery/crawl";
import { companiesHouseOfficers, wikidataLeaders, type RegistryPerson } from "@/lib/contact-discovery/registries";
import { DuplicateIndex, type KnownContact } from "@/lib/contact-discovery/duplicate-check";
import { emptyState, processEvents, type ExhibitorRecord, type RunState } from "@/lib/contact-discovery/batch-processor";
import { buildReports, type EventMeta } from "@/lib/contact-discovery/export-service";
import { assertWritableDatabase, databaseHost, rollbackLedger, type PeopleStore } from "@/lib/contact-discovery/people-store";

const EVENTS: Array<{ slug: string; name: string }> = [
  { slug: "accessabilities-expo-dubai-2026-10-19", name: "ACCESSABILITIES EXPO 2026 (Dubai)" },
  { slug: "ace-aesthetics-conference-and-exhibition-london-2027-03-12", name: "Aesthetics Conference & Exhibition 2027 (London)" },
  { slug: "adf-congres-paris-2026-11-24", name: "ADF CONGRES 2026 (Paris)" },
  { slug: "adhesion-and-bonding-expo-tokyo-chiba-2026-09-30", name: "Adhesion & Bonding Expo 2026 (Chiba)" },
  { slug: "adipec-abu-dhabi-2026-11-02", name: "ADIPEC 2026 (Abu Dhabi)" },
  { slug: "advanced-engineering-belgium-ghent-2027-05-26", name: "Advanced Engineering Belgium 2027 (Ghent)" },
];

const has = (flag: string) => process.argv.includes(`--${flag}`);
const arg = (name: string) => process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);
const outDir = path.join(process.cwd(), "reports", "contact-discovery");
const statePath = path.join(outDir, "progress.json");
const ledgerPath = path.join(outDir, "import-ledger.jsonl");
fs.mkdirSync(outDir, { recursive: true });

const log = (line: string) => {
  console.log(line);
  fs.appendFileSync(path.join(outDir, "run.log"), `${new Date().toISOString()} ${line}\n`);
};
const domainOf = (url: string | null) => {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};
const store = prisma as unknown as PeopleStore;

async function main() {
  const selected = arg("events") ? EVENTS.filter((e) => arg("events")!.split(",").includes(e.slug)) : EVENTS;
  if (selected.length === 0) throw new Error("No matching event slugs.");

  if (has("rollback")) {
    assertWritableDatabase(process.env.DATABASE_URL);
    const ids = fs.existsSync(ledgerPath) ? fs.readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id as string) : [];
    if (!has("confirm")) {
      log(`Rollback dry run: ${ids.length} ledger row(s) would be deleted from ${databaseHost(process.env.DATABASE_URL)}. Re-run with --confirm.`);
      return;
    }
    const deleted = await rollbackLedger(store, ids);
    fs.renameSync(ledgerPath, ledgerPath.replace(/\.jsonl$/, `.rolled-back-${Date.now()}.jsonl`));
    log(`Rollback: deleted ${deleted} of ${ids.length} ledger row(s).`);
    return;
  }

  // Read-only: the six events' exhibitors.
  const exhibitorRows = await prisma.$queryRawUnsafe<
    Array<{ id: string; eventSlug: string; companyName: string; websiteUrl: string | null; country: string | null; companyLinkedInUrl: string | null; email: string | null }>
  >(
    `SELECT id, "eventSlug", "companyName", "websiteUrl", country, "companyLinkedInUrl", email
     FROM "EventExhibitor" WHERE "eventSlug" = ANY($1::text[]) ORDER BY "eventSlug", lower("companyName"), id`,
    selected.map((e) => e.slug)
  );

  const state: RunState = !has("fresh") && fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : emptyState(has("apply") ? "apply" : "dry-run", new Date().toISOString());
  const meta: EventMeta[] = selected.map((e) => ({ ...e, totalExhibitors: exhibitorRows.filter((r) => r.eventSlug === e.slug).length }));
  const writeReports = () => {
    const { workbook, eventCsv, summaries } = buildReports(state, meta);
    fs.writeFileSync(path.join(outDir, "contact-discovery-consolidated.xlsx"), workbook);
    for (const [slug, csv] of Object.entries(eventCsv)) fs.writeFileSync(path.join(outDir, `contacts-${slug}.csv`), csv);
    fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summaries, null, 2));
    return summaries;
  };
  if (has("report")) {
    console.table(writeReports());
    return;
  }

  // Read-only: everything the CRM already shows, for duplicate prevention and "already processed".
  const stored = await prisma.$queryRawUnsafe<Array<{ exhibitorId: string; fullName: string; email: string | null; personLinkedInUrl: string | null; source: string; websiteUrl: string | null; companyName: string }>>(
    `SELECT c."exhibitorId", c."fullName", c.email, c."personLinkedInUrl", c.source, e."websiteUrl", e."companyName"
     FROM "ExhibitorContact" c LEFT JOIN "EventExhibitor" e ON e.id = c."exhibitorId"`
  );
  const directory = await prisma.$queryRawUnsafe<Array<{ id: string; firstName: string | null; lastName: string | null; email: string | null; personLinkedInUrl: string | null; websiteUrl: string | null }>>(
    `SELECT id, "firstName", "lastName", email, "personLinkedInUrl", "websiteUrl" FROM "EventExhibitor" WHERE email IS NOT NULL OR "firstName" IS NOT NULL`
  );
  const known: KnownContact[] = [
    ...stored.map((r) => ({ exhibitorId: r.exhibitorId, domain: domainOf(r.websiteUrl), fullName: r.fullName, email: r.email, personLinkedInUrl: r.personLinkedInUrl, where: `ExhibitorContact/${r.source} (${r.companyName})` })),
    ...directory.map((d) => ({ exhibitorId: d.id, domain: domainOf(d.websiteUrl), fullName: [d.firstName, d.lastName].filter(Boolean).join(" ") || null, email: d.email, personLinkedInUrl: d.personLinkedInUrl, where: "directory contact" })),
  ];
  // Contact files: data/company-contacts/<key>.json, as the People tab resolves them.
  const { getCompanyContacts } = await import("@/lib/companies/company-contacts");
  const filesDir = path.join(process.cwd(), "data", "company-contacts");
  for (const f of fs.readdirSync(filesDir)) {
    const file = JSON.parse(fs.readFileSync(path.join(filesDir, f), "utf8")) as { domain: string; contacts: Array<{ fullName: string; email: string | null; personLinkedInUrl: string | null }> };
    for (const c of file.contacts ?? []) known.push({ exhibitorId: null, domain: file.domain?.includes(".") ? file.domain : null, fullName: c.fullName, email: c.email, personLinkedInUrl: c.personLinkedInUrl, where: `contact file ${f}` });
  }
  const duplicates = new DuplicateIndex(known);

  const exhibitors: ExhibitorRecord[] = exhibitorRows.map((r) => {
    const domain = domainOf(r.websiteUrl);
    const fileContacts = getCompanyContacts(domain, { id: r.id, companyName: r.companyName } as never) ?? [];
    const storedCount = stored.filter((s) => s.exhibitorId === r.id).length;
    return {
      id: r.id,
      eventSlug: r.eventSlug,
      companyName: r.companyName,
      websiteUrl: r.websiteUrl,
      country: r.country,
      companyLinkedInUrl: r.companyLinkedInUrl,
      directoryEmailDomain: r.email?.split("@")[1]?.toLowerCase() ?? null,
      existingContactCount: fileContacts.length + storedCount,
    };
  });

  // Wikidata leaders for every researchable domain, fetched once (batched) and cached.
  const wdCache = path.join(outDir, "wikidata-cache.json");
  let wikidata: Record<string, RegistryPerson[]> = fs.existsSync(wdCache) ? JSON.parse(fs.readFileSync(wdCache, "utf8")) : {};
  const wanted = Array.from(new Set(exhibitors.filter((e) => e.websiteUrl && e.existingContactCount === 0).map((e) => domainOf(e.websiteUrl)!))).filter((d) => !(d in wikidata));
  if (wanted.length) {
    log(`Wikidata: looking up ${wanted.length} domains`);
    const wd = await wikidataLeaders(wanted);
    for (const d of wanted) wikidata[d] = wd.byDomain.get(d) ?? [];
    wd.errors.forEach((e) => log(`Wikidata error: ${e}`));
    fs.writeFileSync(wdCache, JSON.stringify(wikidata));
  }

  const fetchPage = defaultFetchPage();
  const research = async (ex: ExhibitorRecord) => {
    const sources: Array<{ source: string; outcome: string }> = [];
    const crawl = await crawlCompanySite(ex.websiteUrl!, { fetchPage, extraOwnDomains: ex.directoryEmailDomain ? [ex.directoryEmailDomain] : [] });
    sources.push({
      source: "Official website",
      outcome: crawl.finalUrl ? `${crawl.pagesVisited.length} pages, ${crawl.emails.length} emails${crawl.notes.length ? " (" + crawl.notes.join("; ") + ")" : ""}` : crawl.notes.join("; ") || "unavailable",
    });
    const registryPeople: RegistryPerson[] = [];
    const domain = crawl.domain ?? domainOf(ex.websiteUrl);
    const wd = (domain && wikidata[domain]) || wikidata[domainOf(ex.websiteUrl) ?? ""] || [];
    registryPeople.push(...wd);
    sources.push({ source: "Wikidata", outcome: wd.length ? `${wd.length} current leader(s)` : "no match" });
    const uk = /united kingdom|^uk$|england|scotland|wales/i.test(ex.country ?? "") || /\.uk$/.test(domain ?? "");
    if (uk) {
      const ch = await companiesHouseOfficers(ex.companyName, fetchPage);
      registryPeople.push(...ch.officers);
      sources.push({ source: "Companies House", outcome: ch.note });
    } else sources.push({ source: "Companies House", outcome: "not applicable (not a UK company)" });
    return { crawl, registryPeople, sources };
  };

  let applyStore: PeopleStore | undefined;
  if (has("apply")) {
    assertWritableDatabase(process.env.DATABASE_URL);
    const backup = path.join(outDir, `backup-ExhibitorContact-${Date.now()}.json`);
    const all = await store.exhibitorContact.findMany({ where: {} });
    fs.writeFileSync(backup, JSON.stringify(all));
    log(`Backup of ExhibitorContact (${all.length} rows) written to ${backup}`);
    applyStore = store;
    state.mode = "apply";
  }

  log(`Mode: ${applyStore ? "APPLY (writes to " + databaseHost(process.env.DATABASE_URL) + ")" : "dry run (no database writes)"}`);
  await processEvents(
    selected.map((e) => ({ slug: e.slug, exhibitors: exhibitors.filter((x) => x.eventSlug === e.slug) })),
    state,
    {
      research,
      duplicates,
      store: applyStore,
      ledger: (entry) => fs.appendFileSync(ledgerPath, JSON.stringify(entry) + "\n"),
      saveState: (s) => fs.writeFileSync(statePath, JSON.stringify(s)),
      log,
      batchSize: Number(arg("batch-size") ?? 5),
      limit: arg("limit") ? Number(arg("limit")) : undefined,
    }
  );
  console.table(writeReports());
  log(`Reports written to ${outDir}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
