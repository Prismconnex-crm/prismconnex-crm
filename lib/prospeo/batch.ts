/**
 * Prospeo batch for one event's exhibitors (BETT 2027 first). Three separate
 * steps, so credits are spent only when asked and nothing reaches the database
 * before a person has reviewed what Prospeo returned:
 *
 *   1. planBatch   — free. Which exhibitors are eligible (a valid, unshared
 *                    website domain, no contact list or imported contacts yet)
 *                    and the most search credits a run can cost.
 *   2. runSearch   — paid, Search Person only: one page (≤25 people) per
 *                    company, inside a credit budget checked against the live
 *                    balance. Results go to the batch state file, not the DB.
 *   3. runImport   — free, no Prospeo calls. Writes the reviewed search results
 *                    into ExhibitorContact through the pilot's duplicate-safe
 *                    writer (writeProspeoContacts).
 *
 * Emails and mobiles are never revealed: Enrich Person is not called, and the
 * mapper keeps only values Prospeo marks as revealed, which Search never does.
 *
 * Progress is saved after every company, so an interrupted run resumes where
 * it stopped. The database, network, clock and state file are injected, so
 * tests/integration/prospeo-batch.test.ts runs offline.
 */
import {
  getAccountInformation,
  ProspeoError,
  searchAllPeople,
  type ProspeoAccount,
  type ProspeoFetch,
} from "@/lib/prospeo/client";
import { linkedInCompanyKey, mapProspeoResult, rootDomain, type ProspeoContact } from "@/lib/prospeo/map";
import { companyMatchesTarget, resultBelongsTo, searchFiltersFor, type ProspeoTarget } from "@/lib/prospeo/pilot";
import { writeProspeoContacts, type ContactStore, type WriteResult } from "@/lib/prospeo/service";

/** Events the batch may run for. Adding one is a deliberate code change. */
export const ALLOWED_BATCH_EVENTS = ["bett-show-london-2027-01-20"] as const;

/** Search pages per company: one page is at most 25 people and 1 credit. */
export const PAGES_PER_COMPANY = 1;

export type BatchExhibitor = {
  id: string;
  companyName: string;
  websiteUrl: string | null;
  companyLinkedInUrl: string | null;
};

export type SkipReason =
  | "NO_WEBSITE"
  | "INVALID_DOMAIN"
  | "SHARED_DOMAIN"
  | "HAS_CONTACT_LIST"
  | "HAS_IMPORTED_CONTACTS"
  | "ALREADY_SEARCHED"
  | "TOO_MANY_FAILURES";

export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  NO_WEBSITE: "No website in the exhibitor record",
  INVALID_DOMAIN: "Website is not a company domain (social/link page or malformed)",
  SHARED_DOMAIN: "Website domain is shared with another exhibitor at this event",
  HAS_CONTACT_LIST: "Already has a manually imported contact list",
  HAS_IMPORTED_CONTACTS: "Already has imported contacts in the CRM",
  ALREADY_SEARCHED: "Already searched in an earlier run (resume)",
  TOO_MANY_FAILURES: "Search failed too many times; needs a look",
};

/**
 * Hosts that are not a company's own website. Searching them would return
 * that platform's employees (LinkedIn's staff for a linkedin.com URL).
 */
const NON_COMPANY_HOSTS = new Set([
  "linkedin.com",
  "facebook.com",
  "fb.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "youtu.be",
  "tiktok.com",
  "pinterest.com",
  "google.com",
  "sites.google.com",
  "docs.google.com",
  "goo.gl",
  "bit.ly",
  "linktr.ee",
  "wa.me",
  "t.me",
  "eventbrite.com",
  "medium.com",
  "github.com",
  "wixsite.com",
  "wordpress.com",
  "blogspot.com",
  "apple.com",
  "apps.apple.com",
  "play.google.com",
]);

/** Second-level labels under a country TLD that are not a company (acme.co.uk, exa.net.uk, ksiic.or.kr). */
const COUNTRY_SECOND_LEVELS = new Set(["co", "com", "net", "org", "ac", "gov", "edu", "or", "ne", "go", "sch", "ltd", "plc", "nhs", "gob", "gen"]);

/**
 * The registrable domain of a host: eu.anatomage.com → anatomage.com,
 * uk.tdsynnex.com → tdsynnex.com, but acme.co.uk stays. Prospeo's website
 * filter matches a company's main domain, so a subdomain would find nobody.
 */
export function registrableDomain(host: string): string {
  const labels = host.split(".");
  if (labels.length <= 2) return host;
  const tld = labels[labels.length - 1];
  const second = labels[labels.length - 2];
  const keep = tld.length === 2 && COUNTRY_SECOND_LEVELS.has(second) ? 3 : 2;
  return labels.slice(-keep).join(".");
}

const letters = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The exhibitor's website as a searchable company domain, or null. A platform
 * domain (google.com, apple.com …) is accepted only when it is the
 * exhibitor's own — Google exhibiting with edu.google.com — never for a
 * company whose "website" is a page on that platform.
 */
export function validWebsiteDomain(url: string | null | undefined, companyName?: string | null): string | null {
  const host = rootDomain(url)?.replace(/:\d+$/, "").replace(/\.$/, "") ?? null;
  if (!host) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  if (!/\.[a-z]{2,}$/.test(host)) return null; // no bare IPs or numeric TLDs
  const domain = registrableDomain(host);
  const platform = Array.from(NON_COMPANY_HOSTS).find((blocked) => host === blocked || host.endsWith(`.${blocked}`) || domain === blocked);
  if (platform) {
    const brand = platform.split(".")[0];
    const ownCompany = !!companyName && brand.length >= 3 && letters(companyName).startsWith(brand);
    if (!ownCompany) return null;
  }
  return domain;
}

export type SkippedExhibitor = {
  exhibitorId: string;
  companyName: string;
  domain: string | null;
  reason: SkipReason;
};

export type BatchPlan = {
  eventSlug: string;
  totalExhibitors: number;
  targets: ProspeoTarget[];
  skipped: SkippedExhibitor[];
  skippedByReason: Record<SkipReason, number>;
  /** Most search credits the targets can cost: one per company page that returns people. */
  maxCredits: number;
};

export type PlanContext = {
  /** True when data/company-contacts already has people for this exhibitor. */
  hasContactList: (domain: string, companyName: string) => boolean;
  /** Exhibitors with any ExhibitorContact row, whatever its source. */
  exhibitorIdsWithContacts: Set<string>;
  /** Earlier runs, for resume. */
  state?: BatchState | null;
  maxAttempts?: number;
};

export function planBatch(eventSlug: string, exhibitors: BatchExhibitor[], context: PlanContext): BatchPlan {
  const maxAttempts = context.maxAttempts ?? 3;
  const domains = new Map<string, number>();
  for (const exhibitor of exhibitors) {
    const domain = validWebsiteDomain(exhibitor.websiteUrl, exhibitor.companyName);
    if (domain) domains.set(domain, (domains.get(domain) ?? 0) + 1);
  }

  const targets: ProspeoTarget[] = [];
  const skipped: SkippedExhibitor[] = [];
  const skip = (exhibitor: BatchExhibitor, domain: string | null, reason: SkipReason) =>
    skipped.push({ exhibitorId: exhibitor.id, companyName: exhibitor.companyName, domain, reason });

  for (const exhibitor of exhibitors) {
    if (!exhibitor.websiteUrl?.trim()) {
      skip(exhibitor, null, "NO_WEBSITE");
      continue;
    }
    const domain = validWebsiteDomain(exhibitor.websiteUrl, exhibitor.companyName);
    if (!domain) {
      skip(exhibitor, rootDomain(exhibitor.websiteUrl), "INVALID_DOMAIN");
      continue;
    }
    // Two exhibitors on one domain (a group and its brand) cannot be told
    // apart by domain, so neither is searched automatically.
    if ((domains.get(domain) ?? 0) > 1) {
      skip(exhibitor, domain, "SHARED_DOMAIN");
      continue;
    }
    // The People tab keys manual lists by the website's full host
    // (uk.acme.com); check that as well as the shortened search domain.
    const host = rootDomain(exhibitor.websiteUrl);
    if (context.hasContactList(domain, exhibitor.companyName) || (!!host && host !== domain && context.hasContactList(host, exhibitor.companyName))) {
      skip(exhibitor, domain, "HAS_CONTACT_LIST");
      continue;
    }
    if (context.exhibitorIdsWithContacts.has(exhibitor.id)) {
      skip(exhibitor, domain, "HAS_IMPORTED_CONTACTS");
      continue;
    }
    const previous = context.state?.companies[exhibitor.id];
    if (previous && previous.status !== "failed") {
      skip(exhibitor, domain, "ALREADY_SEARCHED");
      continue;
    }
    if (previous && previous.attempts >= maxAttempts) {
      skip(exhibitor, domain, "TOO_MANY_FAILURES");
      continue;
    }
    targets.push({
      exhibitorId: exhibitor.id,
      companyName: exhibitor.companyName,
      domain,
      companyLinkedInSlug: linkedInCompanyKey(exhibitor.companyLinkedInUrl),
    });
  }

  const skippedByReason = Object.fromEntries(
    (Object.keys(SKIP_REASON_TEXT) as SkipReason[]).map((reason) => [reason, skipped.filter((s) => s.reason === reason).length])
  ) as Record<SkipReason, number>;

  return {
    eventSlug,
    totalExhibitors: exhibitors.length,
    targets,
    skipped,
    skippedByReason,
    maxCredits: targets.length * PAGES_PER_COMPANY,
  };
}

// ---------------------------------------------------------------------------
// State (resume)

export type CompanyOutcome = {
  exhibitorId: string;
  companyName: string;
  domain: string;
  companyLinkedInSlug: string | null;
  /** searched: results staged for review · failed: retry next run · imported: written to the CRM. */
  status: "searched" | "failed" | "imported";
  attempts: number;
  searchedAt: string | null;
  creditsUsed: number;
  /** Prospeo served the page free (a repeat within 30 days). */
  free: boolean;
  /** People Prospeo has for the domain; only the first page is fetched. */
  totalCount: number;
  matched: ProspeoContact[];
  /** Results whose current company is not this exhibitor (never imported). */
  otherCompany: number;
  /** Results without a person id or name (never imported). */
  invalid: number;
  error: { code: string; message: string } | null;
  import: (WriteResult & { at: string; rejected: number }) | null;
};

export type BatchState = {
  version: 1;
  eventSlug: string;
  companies: Record<string, CompanyOutcome>;
};

export function emptyState(eventSlug: string): BatchState {
  return { version: 1, eventSlug, companies: {} };
}

// ---------------------------------------------------------------------------
// Search (paid)

/** Errors that end the whole run: retrying another company cannot succeed. */
const FATAL_CODES = new Set(["INVALID_API_KEY", "INSUFFICIENT_CREDITS", "PLAN_REQUIRED", "INVALID_REQUEST", "UNEXPECTED_RESPONSE"]);

export type SearchStop =
  | "COMPLETED"
  | "BUDGET_REACHED"
  | "LIMIT_REACHED"
  | "INSUFFICIENT_BALANCE"
  | "FATAL_ERROR";

export type SearchDeps = {
  apiKey: string;
  fetchImpl?: ProspeoFetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** Hard cap on credits this run may spend. Required: there is no default budget. */
  maxCredits: number;
  /** Credits to leave untouched in the account. */
  minBalance?: number;
  /** Search at most this many companies (e.g. a first trial of 5). */
  limit?: number;
  /** Pause between companies; the lowest plan allows 1 search per second. */
  pauseMs?: number;
  /** Retries per request inside the client (rate limits, transient errors). */
  maxAttemptsPerRequest?: number;
  backoffMs?: number;
  saveState: (state: BatchState) => Promise<void>;
  onProgress?: (event: { index: number; total: number; outcome: CompanyOutcome; creditsSpent: number }) => void;
};

export type SearchSummary = {
  stop: SearchStop;
  stopDetail: string | null;
  balanceBefore: ProspeoAccount;
  balanceAfter: ProspeoAccount | null;
  /** Credits by the balance difference — what Prospeo actually charged. */
  creditsUsedByBalance: number | null;
  /** Credits by counting charged pages in this run. */
  creditsUsedCounted: number;
  searched: number;
  withPeople: number;
  noPeople: number;
  failed: number;
  peopleMatched: number;
};

export async function runSearch(targets: ProspeoTarget[], state: BatchState, deps: SearchDeps): Promise<SearchSummary> {
  if (!Number.isInteger(deps.maxCredits) || deps.maxCredits < 1) {
    throw new Error("runSearch needs maxCredits ≥ 1: set an explicit credit budget.");
  }
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => new Date());
  const pauseMs = deps.pauseMs ?? 1100;
  const minBalance = deps.minBalance ?? 0;

  const balanceBefore = await getAccountInformation({ apiKey: deps.apiKey, fetchImpl: deps.fetchImpl });
  const budget = Math.min(deps.maxCredits, balanceBefore.remainingCredits - minBalance);
  const summary: SearchSummary = {
    stop: "COMPLETED",
    stopDetail: null,
    balanceBefore,
    balanceAfter: null,
    creditsUsedByBalance: null,
    creditsUsedCounted: 0,
    searched: 0,
    withPeople: 0,
    noPeople: 0,
    failed: 0,
    peopleMatched: 0,
  };
  if (budget < 1) {
    summary.stop = "INSUFFICIENT_BALANCE";
    summary.stopDetail = `Balance ${balanceBefore.remainingCredits}, reserve ${minBalance}: nothing to spend.`;
    return summary;
  }

  const queue = targets.slice(0, deps.limit ?? targets.length);
  for (let index = 0; index < queue.length; index += 1) {
    const target = queue[index];
    // Each company can cost at most PAGES_PER_COMPANY credits; never start one
    // that could take the run past its budget.
    if (summary.creditsUsedCounted + PAGES_PER_COMPANY > budget) {
      summary.stop = "BUDGET_REACHED";
      summary.stopDetail = `Spent ${summary.creditsUsedCounted} of a ${budget}-credit budget; ${queue.length - index} companies left for the next run.`;
      break;
    }
    if (index > 0) await sleep(pauseMs);

    const previous = state.companies[target.exhibitorId];
    const outcome: CompanyOutcome = {
      exhibitorId: target.exhibitorId,
      companyName: target.companyName,
      domain: target.domain,
      companyLinkedInSlug: target.companyLinkedInSlug,
      status: "failed",
      attempts: (previous?.attempts ?? 0) + 1,
      searchedAt: now().toISOString(),
      creditsUsed: 0,
      free: false,
      totalCount: 0,
      matched: [],
      otherCompany: 0,
      invalid: 0,
      error: null,
      import: null,
    };

    let fatal = false;
    try {
      const search = await searchAllPeople(searchFiltersFor(target), {
        apiKey: deps.apiKey,
        fetchImpl: deps.fetchImpl,
        sleep,
        maxPages: PAGES_PER_COMPANY,
        maxAttempts: deps.maxAttemptsPerRequest,
        backoffMs: deps.backoffMs,
      });
      outcome.status = "searched";
      outcome.creditsUsed = search.creditsUsed;
      outcome.free = search.results.length > 0 && search.creditsUsed === 0;
      outcome.totalCount = search.totalCount;
      for (const result of search.results) {
        const contact = mapProspeoResult(result);
        if (!contact) outcome.invalid += 1;
        else if (resultBelongsTo(result, target)) outcome.matched.push(contact);
        else outcome.otherCompany += 1;
      }
    } catch (error) {
      const code = error instanceof ProspeoError ? error.code : "UNKNOWN";
      outcome.error = { code, message: error instanceof Error ? error.message : String(error) };
      fatal = FATAL_CODES.has(code);
    }

    state.companies[target.exhibitorId] = outcome;
    await deps.saveState(state);

    summary.creditsUsedCounted += outcome.creditsUsed;
    if (outcome.status === "searched") {
      summary.searched += 1;
      summary.peopleMatched += outcome.matched.length;
      if (outcome.matched.length > 0) summary.withPeople += 1;
      else summary.noPeople += 1;
    } else {
      summary.failed += 1;
    }
    deps.onProgress?.({ index: index + 1, total: queue.length, outcome, creditsSpent: summary.creditsUsedCounted });

    if (fatal) {
      summary.stop = "FATAL_ERROR";
      summary.stopDetail = `${outcome.error?.code}: ${outcome.error?.message}`;
      break;
    }
  }
  if (summary.stop === "COMPLETED" && queue.length < targets.length) {
    summary.stop = "LIMIT_REACHED";
    summary.stopDetail = `Searched the first ${queue.length} of ${targets.length} companies (--limit).`;
  }

  try {
    summary.balanceAfter = await getAccountInformation({ apiKey: deps.apiKey, fetchImpl: deps.fetchImpl });
    summary.creditsUsedByBalance = balanceBefore.remainingCredits - summary.balanceAfter.remainingCredits;
  } catch {
    // The run's results are saved; only the closing balance is unknown.
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Import (free; writes the CRM)

/**
 * Re-check a staged person against the company before writing: the result's
 * company domain or company LinkedIn page must be the exhibitor's. The state
 * file is on disk and could have been edited; this keeps a wrong-company row
 * out of the People tab regardless.
 */
export function contactBelongsTo(contact: ProspeoContact, outcome: Pick<CompanyOutcome, "domain" | "companyLinkedInSlug">): boolean {
  return companyMatchesTarget(
    { domain: contact.companyDomain, linkedInSlug: linkedInCompanyKey(contact.companyLinkedInUrl) },
    outcome
  );
}

export type RevalidateSummary = Array<{ exhibitorId: string; companyName: string; kept: number; rejected: number }>;

/**
 * Re-apply the company check to results already searched, with no Prospeo
 * calls (so no credits): people who fail it move out of `matched` into the
 * other-company count. Imported companies are left as they are.
 */
export function revalidateState(state: BatchState): RevalidateSummary {
  const summary: RevalidateSummary = [];
  for (const outcome of Object.values(state.companies)) {
    if (outcome.status !== "searched") continue;
    const kept = outcome.matched.filter((contact) => contactBelongsTo(contact, outcome));
    const rejected = outcome.matched.length - kept.length;
    outcome.matched = kept;
    outcome.otherCompany += rejected;
    summary.push({ exhibitorId: outcome.exhibitorId, companyName: outcome.companyName, kept: kept.length, rejected });
  }
  return summary;
}

export type ImportDeps = {
  db: ContactStore;
  now?: () => Date;
  saveState: (state: BatchState) => Promise<void>;
  /** Import only these exhibitors (default: every searched company). */
  only?: Set<string>;
  /** Exhibitors to leave out after review. */
  exclude?: Set<string>;
  /** Called just before writing; return false to leave the company alone (e.g. it gained a contact list meanwhile). */
  stillEligible?: (outcome: CompanyOutcome) => Promise<boolean> | boolean;
  onProgress?: (event: { index: number; total: number; outcome: CompanyOutcome }) => void;
};

export type ImportSummary = {
  companies: number;
  imported: number;
  updated: number;
  unchanged: number;
  duplicates: number;
  /** Staged people that failed the company re-check. */
  rejected: number;
  /** Companies left alone because they are no longer eligible. */
  noLongerEligible: number;
  errors: Array<{ exhibitorId: string; companyName: string; message: string }>;
};

export async function runImport(state: BatchState, deps: ImportDeps): Promise<ImportSummary> {
  const now = deps.now ?? (() => new Date());
  const summary: ImportSummary = {
    companies: 0,
    imported: 0,
    updated: 0,
    unchanged: 0,
    duplicates: 0,
    rejected: 0,
    noLongerEligible: 0,
    errors: [],
  };
  const queue = Object.values(state.companies).filter(
    (outcome) =>
      outcome.status === "searched" &&
      outcome.matched.length > 0 &&
      (!deps.only || deps.only.has(outcome.exhibitorId)) &&
      !deps.exclude?.has(outcome.exhibitorId)
  );

  for (let index = 0; index < queue.length; index += 1) {
    const outcome = queue[index];
    try {
      if (deps.stillEligible && !(await deps.stillEligible(outcome))) {
        summary.noLongerEligible += 1;
        continue;
      }
      const verified = outcome.matched.filter((contact) => contactBelongsTo(contact, outcome));
      const rejected = outcome.matched.length - verified.length;
      // Never store an email or mobile from the batch: it only searches, and a
      // search result never carries a revealed value. Belt and braces.
      const safe = verified.map((contact) => ({ ...contact, email: null, mobile: null }));
      const written = await writeProspeoContacts(deps.db, outcome.exhibitorId, safe);
      outcome.status = "imported";
      outcome.import = { ...written, rejected, at: now().toISOString() };
      await deps.saveState(state);

      summary.companies += 1;
      summary.imported += written.imported;
      summary.updated += written.updated;
      summary.unchanged += written.unchanged;
      summary.duplicates += written.duplicates;
      summary.rejected += rejected;
    } catch (error) {
      summary.errors.push({
        exhibitorId: outcome.exhibitorId,
        companyName: outcome.companyName,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    deps.onProgress?.({ index: index + 1, total: queue.length, outcome });
  }
  return summary;
}

