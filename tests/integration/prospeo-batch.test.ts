import { describe, expect, it, vi } from "vitest";
import { getAccountInformation, ProspeoError, type ProspeoSearchResult } from "@/lib/prospeo/client";
import {
  ALLOWED_BATCH_EVENTS,
  contactBelongsTo,
  emptyState,
  planBatch,
  runImport,
  revalidateState,
  runSearch,
  validWebsiteDomain,
  type BatchExhibitor,
  type BatchState,
} from "@/lib/prospeo/batch";
import { assertProspeoAdmin, prospeoAdminEmails } from "@/lib/prospeo/access";
import { companyMatchesTarget } from "@/lib/prospeo/pilot";
import type { ContactStore } from "@/lib/prospeo/service";
import { hasImportedContactList } from "@/lib/companies/company-contacts";

const EVENT = ALLOWED_BATCH_EVENTS[0];
const noSleep = async () => {};
const clock = () => new Date("2026-12-10T12:00:00Z");

function exhibitor(id: string, websiteUrl: string | null, extra: Partial<BatchExhibitor> = {}): BatchExhibitor {
  return { id, companyName: `Company ${id}`, websiteUrl, companyLinkedInUrl: null, ...extra };
}

function result(id: string, domain: string, extra: Record<string, unknown> = {}): ProspeoSearchResult {
  return {
    person: {
      person_id: id,
      full_name: `Person ${id}`,
      linkedin_url: `https://www.linkedin.com/in/person-${id}`,
      current_job_title: "Head of Sales",
      job_history: [{ current: true, seniority: "Head", title: "Head of Sales" }],
      location: { country: "United Kingdom", city: "London" },
      // Masked, as Search returns them: must never be stored.
      email: { status: "VERIFIED", revealed: false, email: "h****@x.com" },
      mobile: { status: "VERIFIED", revealed: false, mobile: "+44 7*** ******" },
      ...extra,
    },
    company: { company_id: `c-${domain}`, name: domain, domain, website: `https://${domain}`, linkedin_url: null },
  };
}

/**
 * Fake Prospeo: /account-information returns a balance that drops by the
 * credits charged; /search-person answers per domain filter. Any other URL
 * (Enrich!) fails the test.
 */
function fakeProspeo(opts: {
  balance?: number;
  byDomain?: Record<string, ProspeoSearchResult[] | { status: number; body: unknown }>;
  totalPages?: number;
  free?: boolean;
}) {
  let balance = opts.balance ?? 100;
  const urls: string[] = [];
  const searchBodies: Array<{ page: number; filters: any }> = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    urls.push(url);
    if (url.endsWith("/account-information")) {
      expect(init.method).toBe("GET");
      return new Response(
        JSON.stringify({ error: false, response: { current_plan: "STARTER", remaining_credits: balance, used_credits: 100 - balance } }),
        { status: 200 }
      );
    }
    if (!url.endsWith("/search-person")) throw new Error(`Unexpected Prospeo endpoint: ${url}`);
    const body = JSON.parse(String(init.body));
    searchBodies.push(body);
    const domain = body.filters.company.websites.include[0];
    const answer = opts.byDomain?.[domain] ?? [];
    if (!Array.isArray(answer)) return new Response(JSON.stringify(answer.body), { status: answer.status });
    if (answer.length === 0) return new Response(JSON.stringify({ error: true, error_code: "NO_RESULTS" }), { status: 400 });
    if (!opts.free) balance -= 1;
    return new Response(
      JSON.stringify({
        error: false,
        free: opts.free ?? false,
        results: answer,
        pagination: { current_page: body.page, per_page: 25, total_page: opts.totalPages ?? 1, total_count: (opts.totalPages ?? 1) * 25 },
      }),
      { status: 200 }
    );
  });
  return { fetchImpl, urls, searchBodies };
}

function memoryStore(initial: Array<Record<string, unknown>> = []) {
  const rows: Array<Record<string, unknown>> = initial.map((r) => ({ ...r }));
  let seq = 0;
  const store: ContactStore = {
    exhibitorContact: {
      async findMany({ where }) {
        return rows.filter((r) => r.exhibitorId === where.exhibitorId && (!where.source || r.source === where.source));
      },
      async createMany({ data, skipDuplicates }) {
        let count = 0;
        for (const row of data) {
          if (rows.some((r) => r.exhibitorId === row.exhibitorId && r.source === row.source && r.externalId === row.externalId)) {
            if (skipDuplicates) continue;
            throw new Error("unique violation");
          }
          rows.push({ ...row, id: `row-${++seq}` });
          count += 1;
        }
        return { count };
      },
      async update({ where, data }) {
        const row = rows.find((r) => r.id === where.id);
        if (!row) throw new Error("not found");
        Object.assign(row, data);
        return row;
      },
    },
  };
  return { store, rows };
}

const noContext = { hasContactList: () => false, exhibitorIdsWithContacts: new Set<string>() };

describe("Prospeo batch — eligibility", () => {
  it("accepts company domains and rejects social/link pages and junk", () => {
    expect(validWebsiteDomain("https://www.Acme.co.uk/about?x=1")).toBe("acme.co.uk");
    expect(validWebsiteDomain("acme.com")).toBe("acme.com");
    expect(validWebsiteDomain("https://www.linkedin.com/company/acme")).toBeNull();
    expect(validWebsiteDomain("https://acme.wixsite.com/home")).toBeNull();
    expect(validWebsiteDomain("https://linktr.ee/acme")).toBeNull();
    expect(validWebsiteDomain("http://192.168.0.1")).toBeNull();
    expect(validWebsiteDomain("not a url")).toBeNull();
    expect(validWebsiteDomain("")).toBeNull();
  });

  it("searches the registrable domain, keeping country suffixes", () => {
    expect(validWebsiteDomain("https://eu.anatomage.com/")).toBe("anatomage.com");
    expect(validWebsiteDomain("https://uk.tdsynnex.com")).toBe("tdsynnex.com");
    expect(validWebsiteDomain("https://www.acme.co.uk")).toBe("acme.co.uk");
    expect(validWebsiteDomain("https://shop.acme.co.uk")).toBe("acme.co.uk");
    expect(validWebsiteDomain("https://exa.net.uk")).toBe("exa.net.uk");
    expect(validWebsiteDomain("https://ksiic.or.kr")).toBe("ksiic.or.kr");
  });

  it("accepts a platform's own domain for that company only", () => {
    expect(validWebsiteDomain("https://edu.google.com", "Google")).toBe("google.com");
    expect(validWebsiteDomain("https://sites.google.com/view/acme", "Acme School Supplies")).toBeNull();
    expect(validWebsiteDomain("https://www.linkedin.com/company/acme", "Acme")).toBeNull();
  });

  it("plans only searchable, unshared, not-yet-imported exhibitors and prices one page each", () => {
    const state = emptyState(EVENT);
    state.companies.done = { status: "searched", attempts: 1 } as BatchState["companies"][string];
    state.companies.flaky = { status: "failed", attempts: 3 } as BatchState["companies"][string];
    state.companies.retry = { status: "failed", attempts: 1 } as BatchState["companies"][string];
    const plan = planBatch(
      EVENT,
      [
        exhibitor("ok", "https://ok.com", { companyLinkedInUrl: "https://www.linkedin.com/company/ok-ltd" }),
        exhibitor("none", null),
        exhibitor("blank", "  "),
        exhibitor("social", "https://facebook.com/x"),
        exhibitor("groupA", "https://group.com"),
        exhibitor("groupB", "http://www.group.com/brand"),
        exhibitor("listed", "https://listed.com"),
        exhibitor("listedHost", "https://uk.hosted.com/en"),
        exhibitor("rows", "https://rows.com"),
        exhibitor("done", "https://done.com"),
        exhibitor("flaky", "https://flaky.com"),
        exhibitor("retry", "https://retry.com"),
      ],
      {
        // Manual lists are keyed by the full host, as the People tab computes it.
        hasContactList: (domain) => domain === "listed.com" || domain === "uk.hosted.com",
        exhibitorIdsWithContacts: new Set(["rows"]),
        state,
        maxAttempts: 3,
      }
    );
    expect(plan.targets.map((t) => t.exhibitorId)).toEqual(["ok", "retry"]);
    expect(plan.targets[0]).toMatchObject({ domain: "ok.com", companyLinkedInSlug: "ok-ltd" });
    expect(plan.maxCredits).toBe(2);
    expect(plan.skippedByReason).toMatchObject({
      NO_WEBSITE: 2,
      INVALID_DOMAIN: 1,
      SHARED_DOMAIN: 2,
      HAS_CONTACT_LIST: 2,
      HAS_IMPORTED_CONTACTS: 1,
      ALREADY_SEARCHED: 1,
      TOO_MANY_FAILURES: 1,
    });
    expect(plan.targets.length + plan.skipped.length).toBe(plan.totalExhibitors);
  });

  it("recognises companies that already have a manual contact list (and not empty ones)", () => {
    expect(hasImportedContactList("acer.com")).toBe(true);
    expect(hasImportedContactList("no-such-company-domain.example")).toBe(false);
    expect(hasImportedContactList(null)).toBe(false);
  });
});

describe("Prospeo batch — search (paid step, offline fakes)", () => {
  const targets = (domains: string[]) =>
    planBatch(EVENT, domains.map((d, i) => exhibitor(`e${i}`, `https://${d}`)), noContext).targets;

  it("searches one page per company, verifies the company, and never calls Enrich", async () => {
    const fake = fakeProspeo({
      byDomain: { "a.com": [result("1", "a.com"), result("2", "other.com"), result("3", "a.com")], "b.com": [] },
      totalPages: 4,
    });
    const state = emptyState(EVENT);
    const saves: number[] = [];
    const summary = await runSearch(targets(["a.com", "b.com"]), state, {
      apiKey: "k",
      fetchImpl: fake.fetchImpl,
      sleep: noSleep,
      now: clock,
      maxCredits: 10,
      saveState: async (s) => void saves.push(Object.keys(s.companies).length),
    });

    expect(fake.urls.filter((u) => u.endsWith("/search-person"))).toHaveLength(2); // page 1 only, though a.com has 4
    expect(fake.searchBodies.every((b) => b.page === 1)).toBe(true);
    expect(fake.urls.every((u) => u.endsWith("/search-person") || u.endsWith("/account-information"))).toBe(true);
    expect(saves).toEqual([1, 2]); // progress saved after every company

    const a = state.companies.e0;
    expect(a).toMatchObject({ status: "searched", creditsUsed: 1, totalCount: 100, otherCompany: 1 });
    expect(a.matched.map((c) => c.externalId)).toEqual(["1", "3"]);
    expect(a.matched.every((c) => c.email === null && c.mobile === null)).toBe(true);
    expect(state.companies.e1).toMatchObject({ status: "searched", creditsUsed: 0, matched: [] });

    expect(summary).toMatchObject({
      stop: "COMPLETED",
      creditsUsedCounted: 1,
      creditsUsedByBalance: 1,
      searched: 2,
      withPeople: 1,
      noPeople: 1,
      peopleMatched: 2,
    });
  });

  it("refuses to run without an explicit credit budget", async () => {
    const fake = fakeProspeo({});
    await expect(
      runSearch(targets(["a.com"]), emptyState(EVENT), { apiKey: "k", fetchImpl: fake.fetchImpl, maxCredits: 0, saveState: async () => {} })
    ).rejects.toThrow(/maxCredits/);
    expect(fake.fetchImpl).not.toHaveBeenCalled();
  });

  it("checks the balance first and searches nothing when it is below the reserve", async () => {
    const fake = fakeProspeo({ balance: 5, byDomain: { "a.com": [result("1", "a.com")] } });
    const summary = await runSearch(targets(["a.com"]), emptyState(EVENT), {
      apiKey: "k",
      fetchImpl: fake.fetchImpl,
      sleep: noSleep,
      maxCredits: 10,
      minBalance: 5,
      saveState: async () => {},
    });
    expect(summary.stop).toBe("INSUFFICIENT_BALANCE");
    expect(fake.urls).toEqual(["https://api.prospeo.io/account-information"]);
  });

  it("stops at the credit budget and resumes with the rest on the next run", async () => {
    const byDomain = Object.fromEntries(["a.com", "b.com", "c.com"].map((d, i) => [d, [result(String(i), d)]]));
    const fake = fakeProspeo({ byDomain });
    const exhibitors = ["a.com", "b.com", "c.com"].map((d, i) => exhibitor(`e${i}`, `https://${d}`));
    const state = emptyState(EVENT);

    const first = await runSearch(planBatch(EVENT, exhibitors, noContext).targets, state, {
      apiKey: "k", fetchImpl: fake.fetchImpl, sleep: noSleep, maxCredits: 2, saveState: async () => {},
    });
    expect(first.stop).toBe("BUDGET_REACHED");
    expect(Object.keys(state.companies)).toEqual(["e0", "e1"]);

    // Resume: the plan now leaves out what was searched.
    const resumed = planBatch(EVENT, exhibitors, { ...noContext, state });
    expect(resumed.targets.map((t) => t.exhibitorId)).toEqual(["e2"]);
    expect(resumed.skippedByReason.ALREADY_SEARCHED).toBe(2);
    const second = await runSearch(resumed.targets, state, {
      apiKey: "k", fetchImpl: fake.fetchImpl, sleep: noSleep, maxCredits: 2, saveState: async () => {},
    });
    expect(second).toMatchObject({ stop: "COMPLETED", searched: 1 });
    expect(fake.searchBodies).toHaveLength(3); // nobody searched twice
  });

  it("honours --limit for a small first trial", async () => {
    const fake = fakeProspeo({ byDomain: { "a.com": [result("1", "a.com")], "b.com": [result("2", "b.com")] } });
    const summary = await runSearch(targets(["a.com", "b.com"]), emptyState(EVENT), {
      apiKey: "k", fetchImpl: fake.fetchImpl, sleep: noSleep, maxCredits: 10, limit: 1, saveState: async () => {},
    });
    expect(summary).toMatchObject({ stop: "LIMIT_REACHED", searched: 1 });
  });

  it("records a transient failure and carries on; it is retried next run", async () => {
    const fake = fakeProspeo({
      byDomain: { "a.com": { status: 500, body: { error: true, error_code: "INTERNAL_ERROR" } }, "b.com": [result("2", "b.com")] },
    });
    const state = emptyState(EVENT);
    const summary = await runSearch(targets(["a.com", "b.com"]), state, {
      apiKey: "k", fetchImpl: fake.fetchImpl, sleep: noSleep, maxCredits: 10, maxAttemptsPerRequest: 2, saveState: async () => {},
    });
    expect(summary).toMatchObject({ stop: "COMPLETED", failed: 1, searched: 1 });
    expect(state.companies.e0).toMatchObject({ status: "failed", attempts: 1, error: { code: "INTERNAL_ERROR" } });
    const next = planBatch(EVENT, [exhibitor("e0", "https://a.com"), exhibitor("e1", "https://b.com")], { ...noContext, state });
    expect(next.targets.map((t) => t.exhibitorId)).toEqual(["e0"]);
  });

  it("waits out rate limits (429) with backoff instead of failing", async () => {
    let calls = 0;
    const base = fakeProspeo({ byDomain: { "a.com": [result("1", "a.com")] } });
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/search-person") && calls++ === 0) return new Response("{}", { status: 429 });
      return base.fetchImpl(url, init);
    });
    const sleeps: number[] = [];
    const state = emptyState(EVENT);
    await runSearch(targets(["a.com"]), state, {
      apiKey: "k", fetchImpl, sleep: async (ms) => void sleeps.push(ms), maxCredits: 5, backoffMs: 1000, saveState: async () => {},
    });
    expect(state.companies.e0.status).toBe("searched");
    expect(sleeps).toContain(1000);
  });

  it("stops the whole run on a fatal error such as INSUFFICIENT_CREDITS", async () => {
    const fake = fakeProspeo({
      byDomain: { "a.com": { status: 400, body: { error: true, error_code: "INSUFFICIENT_CREDITS" } }, "b.com": [result("2", "b.com")] },
    });
    const summary = await runSearch(targets(["a.com", "b.com"]), emptyState(EVENT), {
      apiKey: "k", fetchImpl: fake.fetchImpl, sleep: noSleep, maxCredits: 10, saveState: async () => {},
    });
    expect(summary.stop).toBe("FATAL_ERROR");
    expect(fake.searchBodies).toHaveLength(1);
  });

  it("pauses between companies to respect the 1 request/second plan limit", async () => {
    const fake = fakeProspeo({ byDomain: { "a.com": [result("1", "a.com")], "b.com": [result("2", "b.com")] } });
    const sleeps: number[] = [];
    await runSearch(targets(["a.com", "b.com"]), emptyState(EVENT), {
      apiKey: "k", fetchImpl: fake.fetchImpl, sleep: async (ms) => void sleeps.push(ms), maxCredits: 10, saveState: async () => {},
    });
    expect(sleeps).toEqual([1100]);
  });
});

describe("Prospeo batch — import (free step)", () => {
  async function searchedState() {
    const fake = fakeProspeo({
      byDomain: { "a.com": [result("1", "a.com"), result("1", "a.com"), result("2", "a.com")], "b.com": [result("9", "b.com")] },
    });
    const state = emptyState(EVENT);
    const plan = planBatch(EVENT, [exhibitor("e0", "https://a.com"), exhibitor("e1", "https://b.com")], noContext);
    await runSearch(plan.targets, state, { apiKey: "k", fetchImpl: fake.fetchImpl, sleep: noSleep, maxCredits: 10, saveState: async () => {} });
    return state;
  }

  it("writes verified people once, without emails or mobiles, and is safe to re-run", async () => {
    const state = await searchedState();
    const { store, rows } = memoryStore();
    const first = await runImport(state, { db: store, now: clock, saveState: async () => {} });
    expect(first).toMatchObject({ companies: 2, imported: 3, duplicates: 1, errors: [] });
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.source === "prospeo" && r.email === null && r.mobile === null)).toBe(true);
    expect(rows.find((r) => r.externalId === "1")).toMatchObject({ exhibitorId: "e0", emailStatus: "VERIFIED", country: "United Kingdom" });
    expect(state.companies.e0.status).toBe("imported");

    // Imported companies are not imported again; forcing it still adds nothing.
    expect(await runImport(state, { db: store, saveState: async () => {} })).toMatchObject({ companies: 0, imported: 0 });
    state.companies.e0.status = "searched";
    expect(await runImport(state, { db: store, saveState: async () => {} })).toMatchObject({ imported: 0, unchanged: 2 });
    expect(rows).toHaveLength(3);
  });

  it("never blanks existing data and leaves manual/other-source rows alone", async () => {
    const state = await searchedState();
    const { store, rows } = memoryStore([
      { id: "manual", exhibitorId: "e0", source: "manual", externalId: null, fullName: "Kept", linkedinKey: "person-1" },
      { id: "old", exhibitorId: "e0", source: "prospeo", externalId: "2", fullName: "Person 2", jobTitle: "CEO", city: "Leeds" },
    ]);
    state.companies.e0.matched = state.companies.e0.matched.map((c) => (c.externalId === "2" ? { ...c, city: null } : c));
    await runImport(state, { db: store, saveState: async () => {} });
    expect(rows.find((r) => r.id === "manual")).toMatchObject({ source: "manual", fullName: "Kept", externalId: null });
    expect(rows.find((r) => r.id === "old")).toMatchObject({ jobTitle: "Head of Sales", city: "Leeds" });
  });

  it("re-checks the company before writing and drops wrong-company rows", async () => {
    const state = await searchedState();
    state.companies.e1.matched[0] = { ...state.companies.e1.matched[0], companyDomain: "elsewhere.com" };
    const { store, rows } = memoryStore();
    const summary = await runImport(state, { db: store, saveState: async () => {} });
    expect(summary.rejected).toBe(1);
    expect(rows.some((r) => r.exhibitorId === "e1")).toBe(false);
    expect(contactBelongsTo({ companyDomain: null, companyLinkedInUrl: "https://linkedin.com/company/acme" } as never, { domain: "x.com", companyLinkedInSlug: "acme" })).toBe(true);
  });

  it("honours --only/--exclude and skips companies that are no longer eligible", async () => {
    const state = await searchedState();
    const { store, rows } = memoryStore();
    const summary = await runImport(state, {
      db: store,
      saveState: async () => {},
      exclude: new Set(["e1"]),
      stillEligible: () => false,
    });
    expect(summary).toMatchObject({ companies: 0, noLongerEligible: 1 });
    expect(rows).toHaveLength(0);
    expect(state.companies.e0.status).toBe("searched");
  });

  it("reports a database error per company and continues", async () => {
    const state = await searchedState();
    const { store, rows } = memoryStore();
    const failing: ContactStore = {
      exhibitorContact: {
        ...store.exhibitorContact,
        findMany: async (args) => {
          if (args.where.exhibitorId === "e0") throw new Error("connection reset");
          return store.exhibitorContact.findMany(args);
        },
      },
    };
    const summary = await runImport(state, { db: failing, saveState: async () => {} });
    expect(summary.errors).toEqual([{ exhibitorId: "e0", companyName: "Company e0", message: "connection reset" }]);
    expect(summary.companies).toBe(1);
    expect(rows.map((r) => r.exhibitorId)).toEqual(["e1"]);
    expect(state.companies.e0.status).toBe("searched"); // retried by the next import
  });
});

describe("Prospeo batch — company LinkedIn check", () => {
  const aws = { domain: "amazon.com", companyLinkedInSlug: "amazon-web-services" };

  it("rejects a same-domain result whose company LinkedIn page differs (Amazon vs AWS)", () => {
    expect(companyMatchesTarget({ domain: "amazon.com", linkedInSlug: "amazon" }, aws)).toBe(false);
    expect(companyMatchesTarget({ domain: "amazon.com", linkedInSlug: "amazon-web-services" }, aws)).toBe(true);
  });

  it("accepts a LinkedIn match on another domain, and a domain match when either side lacks LinkedIn", () => {
    const ait = { domain: "aitn.co.uk", companyLinkedInSlug: "advanced-it-services-ait" };
    expect(companyMatchesTarget({ domain: "advanceditservices.co.uk", linkedInSlug: "advanced-it-services-ait" }, ait)).toBe(true);
    expect(companyMatchesTarget({ domain: "abcsprachen.ch", linkedInSlug: "abcsprachen" }, { domain: "abcsprachen.ch", companyLinkedInSlug: null })).toBe(true);
    expect(companyMatchesTarget({ domain: "amazon.com", linkedInSlug: null }, aws)).toBe(true);
    expect(companyMatchesTarget({ domain: "other.com", linkedInSlug: null }, aws)).toBe(false);
  });

  it("drops non-AWS Amazon staff at search time", async () => {
    const amazon = (id: string, slug: string) => {
      const r = result(id, "amazon.com");
      r.company = { ...r.company!, linkedin_url: `https://www.linkedin.com/company/${slug}` };
      return r;
    };
    const fake = fakeProspeo({ byDomain: { "amazon.com": [amazon("1", "amazon"), amazon("2", "amazon-web-services")] } });
    const state = emptyState(EVENT);
    const targets = planBatch(
      EVENT,
      [exhibitor("aws", "https://aws.amazon.com", { companyLinkedInUrl: "https://www.linkedin.com/company/amazon-web-services/" })],
      noContext
    ).targets;
    await runSearch(targets, state, { apiKey: "k", fetchImpl: fake.fetchImpl, sleep: noSleep, maxCredits: 5, saveState: async () => {} });
    expect(state.companies.aws.matched.map((c) => c.externalId)).toEqual(["2"]);
    expect(state.companies.aws.otherCompany).toBe(1);
  });

  it("revalidates saved results without any Prospeo call, leaving imported companies alone", () => {
    const contact = (id: string, slug: string) =>
      ({ externalId: id, companyDomain: "amazon.com", companyLinkedInUrl: `https://www.linkedin.com/company/${slug}` }) as never;
    const state = emptyState(EVENT);
    state.companies.aws = {
      exhibitorId: "aws", companyName: "AWS", domain: "amazon.com", companyLinkedInSlug: "amazon-web-services",
      status: "searched", attempts: 1, searchedAt: null, creditsUsed: 1, free: false, totalCount: 2,
      matched: [contact("1", "amazon"), contact("2", "amazon-web-services")], otherCompany: 0, invalid: 0, error: null, import: null,
    };
    state.companies.done = { ...state.companies.aws, exhibitorId: "done", status: "imported", matched: [contact("3", "amazon")] };
    expect(revalidateState(state)).toEqual([{ exhibitorId: "aws", companyName: "AWS", kept: 1, rejected: 1 }]);
    expect(state.companies.aws.matched).toHaveLength(1);
    expect(state.companies.aws.otherCompany).toBe(1);
    expect(state.companies.done.matched).toHaveLength(1);
  });
});

describe("Prospeo account information and access", () => {
  it("reads the balance from the free endpoint", async () => {
    const fake = fakeProspeo({ balance: 42 });
    expect(await getAccountInformation({ apiKey: "k", fetchImpl: fake.fetchImpl })).toMatchObject({
      currentPlan: "STARTER",
      remainingCredits: 42,
    });
    const bad = vi.fn(async () => new Response(JSON.stringify({ error: true, error_code: "INVALID_API_KEY" }), { status: 401 }));
    await expect(getAccountInformation({ apiKey: "k", fetchImpl: bad })).rejects.toBeInstanceOf(ProspeoError);
  });

  it("allows only ADMINs, and only listed emails when an allow-list is set", () => {
    expect(() => assertProspeoAdmin({ email: "a@x.com", role: "SALES_REP" }, null)).toThrow(/ADMIN/);
    expect(() => assertProspeoAdmin({ email: "a@x.com", role: "ADMIN" }, null)).not.toThrow();
    const list = prospeoAdminEmails(" Boss@X.com , ops@x.com ");
    expect(() => assertProspeoAdmin({ email: "boss@x.com", role: "ADMIN" }, list)).not.toThrow();
    expect(() => assertProspeoAdmin({ email: "stranger@x.com", role: "ADMIN" }, list)).toThrow(/not allowed/);
    expect(prospeoAdminEmails("")).toBeNull();
  });
});
