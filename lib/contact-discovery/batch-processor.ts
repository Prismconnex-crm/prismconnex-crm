/**
 * Event-by-event, batch-by-batch driver for free contact discovery.
 *
 * Events run in the order given; each event's eligible exhibitors are split
 * into batches (default 5). A batch is researched in parallel (five different
 * websites — each site itself is crawled politely, one page at a time), then
 * its companies are de-duplicated and, only when a store is supplied, imported
 * one by one. Progress is saved after every company, so an interrupted run
 * resumes without repeating finished work or creating duplicates.
 *
 * Without a store (dry run) nothing is written anywhere except the local
 * progress file: contacts are marked "Eligible (dry run)".
 */
import type { CrawlResult } from "@/lib/contact-discovery/crawl";
import type { RegistryPerson } from "@/lib/contact-discovery/registries";
import { buildCandidates, type ContactCandidate, type GeneralEmail } from "@/lib/contact-discovery/candidates";
import { DuplicateIndex } from "@/lib/contact-discovery/duplicate-check";
import { importCompanyContacts, type PeopleStore } from "@/lib/contact-discovery/people-store";

export type CompanyStatus =
  | "Pending"
  | "Researching"
  | "Research Completed"
  | "Contacts Found"
  | "No Public Contacts Found"
  | "Imported"
  | "Import Failed"
  | "Verification Failed"
  | "Research Failed"
  | "Skipped - no website on record"
  | "Skipped - already has contacts";

export type ContactStatus =
  | "Eligible (dry run)"
  | "Imported"
  | "Duplicate Skipped"
  | "Not Eligible"
  | "Import Failed"
  | "Verification Failed";

export type ExhibitorRecord = {
  id: string;
  eventSlug: string;
  companyName: string;
  websiteUrl: string | null;
  country: string | null;
  companyLinkedInUrl: string | null;
  /** Domain of the directory's contact email, counted as the company's own. */
  directoryEmailDomain: string | null;
  /** People already on the People tab (contact file or stored rows), counted by the caller. */
  existingContactCount: number;
};

export type TrackedContact = ContactCandidate & { status: ContactStatus; statusReason: string | null; importedId: string | null };

export type CompanyProgress = {
  exhibitorId: string;
  eventSlug: string;
  companyName: string;
  website: string | null;
  domain: string | null;
  batch: number | null;
  status: CompanyStatus;
  reason: string | null;
  contacts: TrackedContact[];
  generalEmails: GeneralEmail[];
  sources: Array<{ source: string; outcome: string }>;
  pagesVisited: number;
  updatedAt: string;
};

export type RunState = {
  version: 1;
  mode: "dry-run" | "apply";
  startedAt: string;
  updatedAt: string;
  companies: Record<string, CompanyProgress>;
  lastCompleted: { eventSlug: string; batch: number; exhibitorId: string; companyName: string } | null;
  nextPending: { eventSlug: string; batch: number; exhibitorId: string; companyName: string } | null;
  errors: Array<{ at: string; exhibitorId: string | null; message: string }>;
};

export type ResearchResult = { crawl: CrawlResult | null; registryPeople: RegistryPerson[]; sources: Array<{ source: string; outcome: string }> };

export type ProcessorDeps = {
  research: (exhibitor: ExhibitorRecord) => Promise<ResearchResult>;
  duplicates: DuplicateIndex;
  /** Omit for a dry run. */
  store?: PeopleStore;
  ledger?: (entry: { id: string; exhibitorId: string; externalId: string | null; at: string }) => void;
  saveState: (state: RunState) => void;
  now?: () => string;
  log?: (line: string) => void;
  batchSize?: number;
  /** Stop after this many newly researched companies (for smoke runs). */
  limit?: number;
};

const TERMINAL: CompanyStatus[] = [
  "Contacts Found",
  "No Public Contacts Found",
  "Imported",
  "Skipped - no website on record",
  "Skipped - already has contacts",
];

export function emptyState(mode: RunState["mode"], now: string): RunState {
  return { version: 1, mode, startedAt: now, updatedAt: now, companies: {}, lastCompleted: null, nextPending: null, errors: [] };
}

const domainOf = (url: string | null) => {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

export async function processEvents(
  events: Array<{ slug: string; exhibitors: ExhibitorRecord[] }>,
  state: RunState,
  deps: ProcessorDeps
): Promise<RunState> {
  const now = deps.now ?? (() => new Date().toISOString());
  const log = deps.log ?? (() => {});
  const batchSize = deps.batchSize ?? 5;
  const researchCache = new Map<string, Promise<ResearchResult>>();
  let researched = 0;

  const save = () => {
    state.updatedAt = now();
    deps.saveState(state);
  };

  const record = (ex: ExhibitorRecord, patch: Partial<CompanyProgress>) => {
    // Absent on first sight of an exhibitor; its fields override the defaults below.
    const prior: Partial<CompanyProgress> | undefined = state.companies[ex.id];
    state.companies[ex.id] = {
      exhibitorId: ex.id,
      eventSlug: ex.eventSlug,
      companyName: ex.companyName,
      website: ex.websiteUrl,
      domain: domainOf(ex.websiteUrl),
      batch: null,
      status: "Pending",
      reason: null,
      contacts: [],
      generalEmails: [],
      sources: [],
      pagesVisited: 0,
      ...prior,
      ...patch,
      updatedAt: now(),
    };
  };

  // Already-imported contacts from an earlier (interrupted) run join the duplicate index.
  for (const c of Object.values(state.companies)) {
    for (const t of c.contacts) {
      if (t.status === "Imported")
        deps.duplicates.add({ exhibitorId: c.exhibitorId, domain: c.domain, fullName: t.fullName, email: t.email, personLinkedInUrl: t.personLinkedInUrl, where: `imported earlier in this run (${c.companyName})` });
    }
  }

  for (const event of events) {
    const eligible: ExhibitorRecord[] = [];
    for (const ex of event.exhibitors) {
      const prior = state.companies[ex.id];
      // A dry-run result is reused (not re-researched) when the same state is later applied.
      if (prior && TERMINAL.includes(prior.status) && !(deps.store && prior.status === "Contacts Found" && prior.contacts.some((c) => c.status === "Eligible (dry run)"))) continue;
      if (!ex.websiteUrl) {
        record(ex, { status: "Skipped - no website on record", reason: "No official website in the exhibitor record; no free source to research it from" });
        continue;
      }
      if (ex.existingContactCount > 0) {
        record(ex, { status: "Skipped - already has contacts", reason: `People tab already lists ${ex.existingContactCount} contact(s)` });
        continue;
      }
      eligible.push(ex);
    }
    save();
    log(`${event.slug}: ${event.exhibitors.length} exhibitors, ${eligible.length} to research`);

    for (let b = 0; b < eligible.length; b += batchSize) {
      if (deps.limit !== undefined && researched >= deps.limit) return state;
      const batchNo = Math.floor(b / batchSize) + 1;
      const batch = eligible.slice(b, b + batchSize);
      state.nextPending = { eventSlug: event.slug, batch: batchNo, exhibitorId: batch[0].id, companyName: batch[0].companyName };

      // 1. Research (parallel across the batch; reuse an existing dry-run result or same-domain research).
      const results = await Promise.all(
        batch.map(async (ex) => {
          const prior = state.companies[ex.id];
          if (prior && prior.status === "Contacts Found" && prior.contacts.length) return { ex, reuse: true as const };
          record(ex, { status: "Researching", batch: batchNo });
          const key = domainOf(ex.websiteUrl) ?? ex.id;
          if (!researchCache.has(key)) researchCache.set(key, deps.research(ex));
          try {
            return { ex, reuse: false as const, result: await researchCache.get(key)! };
          } catch (error) {
            return { ex, reuse: false as const, error: (error as Error).message };
          }
        })
      );
      researched += batch.length;

      // 2–8. Per company: candidates → duplicate check → import → verify → record.
      for (const r of results) {
        const ex = r.ex;
        let contacts: TrackedContact[];
        let generalEmails: GeneralEmail[];
        if (r.reuse) {
          contacts = state.companies[ex.id].contacts;
          generalEmails = state.companies[ex.id].generalEmails;
        } else if ("error" in r && r.error) {
          record(ex, { status: "Research Failed", reason: r.error, batch: batchNo });
          state.errors.push({ at: now(), exhibitorId: ex.id, message: r.error });
          save();
          continue;
        } else {
          const res = (r as { result: ResearchResult }).result;
          const built = buildCandidates(
            { exhibitorId: ex.id, companyName: ex.companyName, country: ex.country, website: ex.websiteUrl },
            res.crawl,
            res.registryPeople,
            now()
          );
          generalEmails = built.generalEmails;
          contacts = built.contacts.map((c) => ({ ...c, status: c.eligible ? "Eligible (dry run)" : "Not Eligible", statusReason: c.ineligibleReason, importedId: null }));
          record(ex, {
            status: "Research Completed",
            batch: batchNo,
            sources: res.sources,
            pagesVisited: res.crawl?.pagesVisited.length ?? 0,
            domain: res.crawl?.domain ?? domainOf(ex.websiteUrl),
          });
        }

        // duplicate check (against the CRM and everything accepted earlier in this run)
        for (const c of contacts) {
          if (c.status !== "Eligible (dry run)") continue;
          const verdict = deps.duplicates.check(c);
          if (verdict.duplicate) {
            c.status = "Duplicate Skipped";
            c.statusReason = verdict.reason;
          } else {
            deps.duplicates.add({ exhibitorId: ex.id, domain: c.domain, fullName: c.fullName, email: c.email, personLinkedInUrl: c.personLinkedInUrl, where: `this run (${ex.companyName})` });
          }
        }

        let status: CompanyStatus = contacts.some((c) => c.status === "Eligible (dry run)" || c.status === "Duplicate Skipped") ? "Contacts Found" : "No Public Contacts Found";
        if (deps.store) {
          const toImport = contacts.filter((c) => c.status === "Eligible (dry run)");
          const outcomes = await importCompanyContacts(deps.store, toImport, ex.companyLinkedInUrl, deps.ledger ?? (() => {}));
          outcomes.forEach((o, i) => {
            toImport[i].status = o.status;
            toImport[i].statusReason = o.error ?? null;
            toImport[i].importedId = o.id ?? null;
          });
          if (outcomes.some((o) => o.status === "Import Failed")) status = "Import Failed";
          else if (outcomes.some((o) => o.status === "Verification Failed")) status = "Verification Failed";
          else if (outcomes.length) status = "Imported";
        }
        record(ex, { status, contacts, generalEmails, batch: batchNo });
        state.lastCompleted = { eventSlug: event.slug, batch: batchNo, exhibitorId: ex.id, companyName: ex.companyName };
        save();
        log(`  [${event.slug} b${batchNo}] ${ex.companyName}: ${status} (${contacts.filter((c) => c.status !== "Not Eligible").length} people, ${contacts.filter((c) => c.email).length} emails)`);
      }
    }
  }
  state.nextPending = null;
  save();
  return state;
}
