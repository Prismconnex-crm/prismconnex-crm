import { describe, expect, it } from "vitest";
import { emailMatchesName, emailType, extractPage, looksLikeName, plausiblePerson, titleNamesOtherOrganisation } from "@/lib/contact-discovery/extract";
import { candidateLinks, discoverSite, pageKind, parseRobots, robotsAllows, type FetchResult, type PageFetcher } from "@/lib/contact-discovery/crawl";
import { compareWithCrm } from "@/lib/contact-discovery/compare";
import { importCompany, type DiscoveryStore } from "@/lib/contact-discovery/import";
import type { CompanyContact } from "@/lib/companies/company-contacts";

const SRC = "https://www.acme.co.uk/team";
const opts = { sourceUrl: SRC, domains: ["acme.co.uk"], teamPage: true };

const TEAM_PAGE = `
<html><head><title>Team</title><script>var x = "spam@acme.co.uk";</script></head><body>
<nav><a href="/contact">Contact Us</a></nav>
<div class="card"><h3>Jane Doe</h3><p>Sales Director</p>
  <a href="mailto:jane.doe@acme.co.uk">Email Jane</a>
  <a href="https://www.linkedin.com/in/jane-doe-123/">LinkedIn</a></div>
<div class="card"><h3>Tom Brown</h3><p>Head of Partnerships</p>
  <a href="https://uk.linkedin.com/in/tombrown">in</a></div>
<div class="card"><h3>Priya Shah – Marketing Manager</h3><p>priya [at] acme [dot] co [dot] uk</p></div>
<div class="card"><h3>Our Team</h3><p>Meet the people</p></div>
<p>Questions? <a href="mailto:info@acme.co.uk">info@acme.co.uk</a> or sales@acme.co.uk</p>
<p>Write to bob@acme.co.uk any time.</p>
<p>Our agency: hello@webagency.com · gmail: someone@gmail.com</p>
<p>Protected: <a href="/cdn-cgi/l/email-protection#abc"><span class="__cf_email__" data-cfemail="1a2b3c">[email&#160;protected]</span></a></p>
<p>Tel: +44 (0)20 7946 0018 · <a href="tel:+442079460019">Call</a> · Founded 2004</p>
<img src="logo@2x.png">
</body></html>`;

describe("contact discovery — extraction", () => {
  const page = extractPage(TEAM_PAGE, opts);

  it("ties an email to the name next to it only when they agree, with title and LinkedIn", () => {
    const jane = page.people.find((p) => p.fullName === "Jane Doe");
    expect(jane).toMatchObject({ email: "jane.doe@acme.co.uk", jobTitle: "Sales Director", linkedInUrl: "https://www.linkedin.com/in/jane-doe-123/", sourceUrl: SRC, evidence: "email+name" });
    const priya = page.people.find((p) => p.fullName === "Priya Shah");
    expect(priya).toMatchObject({ email: "priya@acme.co.uk", jobTitle: "Marketing Manager" });
  });

  it("keeps team-card people without an email (flagged later) and never invents one", () => {
    const tom = page.people.find((p) => p.fullName === "Tom Brown");
    expect(tom).toMatchObject({ email: null, jobTitle: "Head of Partnerships", linkedInUrl: "https://uk.linkedin.com/in/tombrown", evidence: "team-card" });
    expect(page.people.map((p) => p.fullName)).not.toContain("Our Team");
  });

  it("separates company mailboxes, unattributed personal addresses and other domains", () => {
    expect(page.genericEmails.map((e) => e.email).sort()).toEqual(["info@acme.co.uk", "sales@acme.co.uk"]);
    expect(page.unattributedEmails.map((e) => e.email)).toEqual(["bob@acme.co.uk"]);
    expect(page.offDomainEmails).toBe(2);
    const all = [...page.people.map((p) => p.email), ...page.genericEmails.map((e) => e.email), ...page.unattributedEmails.map((e) => e.email)];
    expect(all).not.toContain("spam@acme.co.uk"); // inside <script>
    expect(all.some((e) => e?.includes("png"))).toBe(false);
  });

  it("counts protected addresses without decoding them", () => {
    expect(page.protectedEmails).toBeGreaterThan(0);
  });

  it("collects business phone numbers but not years", () => {
    expect(page.phones.map((p) => p.phone.replace(/\D/g, ""))).toEqual(expect.arrayContaining(["4402079460018", "442079460019"]));
    expect(page.phones.some((p) => p.phone.replace(/\D/g, "") === "2004")).toBe(false);
  });

  it("reads schema.org Person data", () => {
    const html = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","employee":[{"@type":"Person","name":"Ana Lima","jobTitle":"CEO","email":"mailto:ana.lima@acme.co.uk","sameAs":["https://www.linkedin.com/in/analima"]}]}</script>`;
    expect(extractPage(html, opts).people).toEqual([
      { fullName: "Ana Lima", jobTitle: "CEO", email: "ana.lima@acme.co.uk", linkedInUrl: "https://www.linkedin.com/in/analima", sourceUrl: SRC, evidence: "schema" },
    ]);
  });

  it("does not attribute an email to a name that disagrees with it", () => {
    const html = `<div><h3>Mark Green</h3><p>CEO</p><a href="mailto:sarah@acme.co.uk">Email</a></div>`;
    const result = extractPage(html, opts);
    expect(result.people.find((p) => p.email === "sarah@acme.co.uk")).toBeUndefined();
    expect(result.unattributedEmails.map((e) => e.email)).toEqual(["sarah@acme.co.uk"]);
    expect(result.people.find((p) => p.fullName === "Mark Green")?.email).toBeNull();
  });

  it("only collects email-less people on team/about pages", () => {
    const html = `<h3>Tom Brown</h3><p>Head of Partnerships</p>`;
    expect(extractPage(html, { ...opts, teamPage: false }).people).toEqual([]);
  });

  it("classifies role mailboxes and checks names", () => {
    for (const generic of ["info@a.com", "sales.uk@a.com", "customer-service@a.com", "hello@a.com", "uk-sales@a.com", "no-reply@a.com"]) expect(emailType(generic)).toBe("generic");
    for (const personal of ["jane.doe@a.com", "jdoe@a.com", "priya@a.com"]) expect(emailType(personal)).toBe("personal");
    expect(emailMatchesName("j.doe@a.com", "Jane Doe")).toBe(true);
    expect(emailMatchesName("doej@a.com", "Jane Doe")).toBe(true);
    expect(emailMatchesName("jean-luc.picard@a.com", "Jean-Luc Picard")).toBe(true);
    expect(emailMatchesName("jo@a.com", "Jane Doe")).toBe(false);
    expect(looksLikeName("Contact Us")).toBe(false);
    expect(looksLikeName("Sales Director")).toBe(false);
    expect(looksLikeName("Isabelle von Niederhäusern")).toBe(true);
    expect(extractPage("<p>Felix Ramos</p><p>Product Adoption Managers</p>", opts).people[0]?.jobTitle).toBe("Product Adoption Managers");
  });
});

describe("contact discovery — regressions from the BETT trial", () => {
  it("pairs each leadership card with its own title (Arbor layout) and reads names like De'Vere", () => {
    const html = ["Our leadership team", "Oliver Hartley", "Chief Executive Officer", "Rosalind De’Vere", "Chief Revenue Officer", "Grace Whitfield", "Chief Marketing Officer", "Nadia Kershaw", "Chief of Customer Success", "Ed Fairbanks", "Finance Director"]
      .map((line) => `<p>${line}</p>`)
      .join("");
    const people = extractPage(html, { ...opts, companyName: "Arbor Education Partners" }).people.map((p) => [p.fullName, p.jobTitle]);
    expect(people).toEqual([
      ["Oliver Hartley", "Chief Executive Officer"],
      ["Rosalind De’Vere", "Chief Revenue Officer"],
      ["Grace Whitfield", "Chief Marketing Officer"],
      ["Nadia Kershaw", "Chief of Customer Success"],
      ["Ed Fairbanks", "Finance Director"],
    ]);
  });

  it("drops quoted customers whose title names another organisation", () => {
    const html = "<p>Clare Penrose</p><p>Chief Finance & Operations Officer, Riverside Education Trust</p><p>Owen Marsh</p><p>Head of HR, Northfield College</p><p>Jo Bloggs</p><p>Head of Sales, Arbor Education</p>";
    expect(extractPage(html, { ...opts, companyName: "Arbor Education Partners" }).people.map((p) => p.fullName)).toEqual(["Jo Bloggs"]);
    expect(titleNamesOtherOrganisation("Business Manager at Hillcrest School", "Arbor Education Partners")).toBe(true);
    expect(titleNamesOtherOrganisation("Sales Director", "Arbor Education Partners")).toBe(false);
  });

  it("rejects product names and sentence-like 'titles'", () => {
    const html = "<p>Amazon SageMaker</p><p>Browse all product pricing</p><p>Knowledge Center</p><p>AWS Support Overview</p><p>Planning Strategy</p><p>Identify schools likely to exceed PAN, remain stable or need support</p><p>End User Computing</p><p>Developer Tools</p><p>Contract Builder</p><p>School and trust-wide reports in minutes. Filter by school, date, manager and department</p>";
    expect(extractPage(html, opts).people).toEqual([]);
  });

  it("treats product/region mailboxes as company emails", () => {
    expect(emailType("table.europe@example-medical.com")).toBe("generic");
    expect(emailType("danielb.sl@example-medical.com")).toBe("personal");
  });

  it("matches page kinds on whole path words and short labels only", () => {
    expect(pageKind("https://arbor-education.com/sampeople/")).toBeNull();
    expect(pageKind("https://www.applicaa.com/mat-management")).toBeNull();
    expect(pageKind("https://x.com/leadership-team")).toBe("team");
    expect(pageKind("https://x.com/p/9", "About Aurora")).toBe("about");
    expect(pageKind("https://x.com/p/9", "Learn about our pricing")).toBeNull();
    expect(pageKind("https://x.com/our-people/")).toBe("team");
    expect(pageKind("https://x.com/rds/aurora/features/", "Learn more about Aurora's new features and pricing")).toBeNull();
    expect(pageKind("https://x.com/p/123", "Meet the team")).toBe("team");
    const links = candidateLinks('<a href="/contact-us/?nc2=h_ut_cu">Contact</a><a href="/contact-us/?nc1=f_m&amp;x=1">Contact us</a>', "https://aws.amazon.com/", ["amazon.com"]);
    expect(links.map((l) => l.url)).toEqual(["https://aws.amazon.com/contact-us/"]);
  });
});

describe("contact discovery — regressions from Batch 1", () => {
  it("does not read feature headings and marketing copy as people", () => {
    const html = `<h3>One Inbox, all your leads</h3><p>Never miss a lead</p>
      <h3>Website Assistant</h3><p>Turn website visitors into leads 24/7 with your website assistant</p>
      <h3>Busy Practices</h3><p>Run your clinic efficiently with simplified lead and follow-up tools.</p>`;
    expect(extractPage(html, opts).people).toEqual([]);
  });

  it("drops a founder title that a page template repeats under everyone, keeps the people", () => {
    const html = ["Ann Example", "Bob Sample", "Cara Placeholder"].map((n) => `<h4>${n}</h4><p>Co-Founder & Head of Product</p>`).join("");
    const people = extractPage(html, opts).people;
    expect(people.map((p) => p.fullName)).toEqual(["Ann Example", "Bob Sample", "Cara Placeholder"]);
    expect(people.every((p) => p.jobTitle === null)).toBe(true);
  });

  it("drops product menus, navigation, plural headings and the company itself; keeps real people", () => {
    const card = (fullName: string, jobTitle: string | null, evidence: "team-card" | "schema" = "team-card") =>
      plausiblePerson({ fullName, jobTitle, email: null, linkedInUrl: null, sourceUrl: SRC, evidence }, "Acme Outdoor Living");
    expect(card("Dining Tables", "Stacking Dining Chairs")).toBeNull();
    expect(card("Site Map", "National Accounts")).toBeNull();
    expect(card("Right Now", "Project Managers")).toBeNull();
    expect(card("Casey Fictional", "ADM & Associates")).toBeNull();
    expect(card("Acme Outdoor", null, "schema")).toBeNull();
    expect(card("Alex Example", "Material Manager Othercorp Products Ltd.")).toBeNull();
    expect(card("Jo Fictional", "Founder and CEO Read Bio")?.jobTitle).toBe("Founder and CEO");
    expect(card("Ren H. Fictional", "Sales Manager")?.fullName).toBe("Ren H. Fictional");
    expect(card("L C", null, "schema")).toBeNull();
    expect(card("Sam Sample", "Product Adoption Managers")?.jobTitle).toBe("Product Adoption Managers");
  });

  it("trims a trailing dash from a title", () => {
    const people = extractPage(`<h4>Dana Fictional</h4><p>Sales Executive -</p>`, opts).people;
    expect(people[0]?.jobTitle).toBe("Sales Executive");
  });
});

describe("contact discovery — robots.txt", () => {
  const robots = `
User-agent: Googlebot
Disallow: /

User-agent: *
Disallow: /private/
Disallow: /*.php$
Allow: /private/contact
Crawl-delay: 2
`;
  it("uses the * group and honours Allow/Disallow/wildcards", () => {
    const rules = parseRobots(robots);
    expect(rules.crawlDelaySec).toBe(2);
    expect(robotsAllows(rules, "/team")).toBe(true);
    expect(robotsAllows(rules, "/private/staff")).toBe(false);
    expect(robotsAllows(rules, "/private/contact")).toBe(true);
    expect(robotsAllows(rules, "/index.php")).toBe(false);
    expect(robotsAllows(rules, "/index.php?x=1")).toBe(true);
  });
  it("prefers a group naming our crawler", () => {
    const rules = parseRobots("User-agent: *\nAllow: /\n\nUser-agent: ContactDiscoveryBot\nDisallow: /");
    expect(robotsAllows(rules, "/contact")).toBe(false);
  });
});

/** A fake website: path → page; records request order and timing. */
function fakeSite(pages: Record<string, Partial<FetchResult> | string>, redirectHomeTo?: string) {
  const requests: string[] = [];
  const fetcher: PageFetcher = async (url) => {
    requests.push(url);
    const u = new URL(url);
    if (u.pathname === "/" && redirectHomeTo) {
      return { status: 200, url: redirectHomeTo, contentType: "text/html", body: typeof pages["/"] === "string" ? (pages["/"] as string) : "" };
    }
    const page = pages[u.pathname];
    if (page === undefined) return { status: 404, url, contentType: "text/html", body: "not found" };
    if (typeof page === "string") return { status: 200, url, contentType: u.pathname === "/robots.txt" ? "text/plain" : "text/html", body: page };
    return { status: 200, url, contentType: "text/html", body: "", ...page };
  };
  return { fetcher, requests };
}

describe("contact discovery — site crawl", () => {
  const home = `<a href="/about-us">About</a><a href="/our-team">Meet the team</a><a href="/contact">Contact</a><a href="/blog/post">Blog</a><a href="https://other.com/team">x</a>`;

  it("visits robots.txt first, then team/contact pages on the same site, and skips disallowed ones", async () => {
    const sleeps: number[] = [];
    const site = fakeSite({
      "/robots.txt": "User-agent: *\nDisallow: /contact",
      "/": home,
      "/our-team": `<h3>Jane Doe</h3><p>Sales Director</p><a href="mailto:jane.doe@acme.co.uk">e</a>`,
      "/about-us": `<p>info@acme.co.uk</p>`,
    });
    const result = await discoverSite("https://www.acme.co.uk", "acme.co.uk", { fetcher: site.fetcher, sleep: async (ms) => void sleeps.push(ms), minDelayMs: 1500 });
    expect(site.requests[0]).toBe("https://www.acme.co.uk/robots.txt");
    expect(site.requests).not.toContain("https://www.acme.co.uk/contact");
    expect(site.requests.some((u) => u.includes("blog") || u.includes("other.com"))).toBe(false);
    expect(result.pages.find((p) => p.url.endsWith("/contact"))?.outcome).toBe("robots-disallowed");
    expect(result.people).toMatchObject([{ fullName: "Jane Doe", email: "jane.doe@acme.co.uk", sourceUrl: "https://www.acme.co.uk/our-team" }]);
    expect(result.genericEmails.map((e) => e.email)).toEqual(["info@acme.co.uk"]);
    expect(result.robots).toBe("ok");
  });

  it("does not crawl a site whose robots.txt errors", async () => {
    const site = fakeSite({ "/robots.txt": { status: 503, contentType: "text/plain" }, "/": home });
    const result = await discoverSite("https://acme.co.uk", "acme.co.uk", { fetcher: site.fetcher, sleep: async () => {} });
    expect(site.requests).toEqual(["https://acme.co.uk/robots.txt"]);
    expect(result.robots).toBe("unreadable");
    expect(result.error).toMatch(/robots/);
  });

  it("does not crawl when robots.txt disallows everything", async () => {
    const site = fakeSite({ "/robots.txt": "User-agent: *\nDisallow: /", "/": home });
    await discoverSite("https://acme.co.uk", "acme.co.uk", { fetcher: site.fetcher, sleep: async () => {} });
    expect(site.requests).toEqual(["https://acme.co.uk/robots.txt"]);
  });

  it("honours Crawl-delay and caps the page budget", async () => {
    const sleeps: number[] = [];
    const many = Array.from({ length: 20 }, (_, i) => `<a href="/team/p${i}">Team ${i}</a>`).join("");
    const pages: Record<string, string> = { "/robots.txt": "User-agent: *\nCrawl-delay: 4", "/": many };
    for (let i = 0; i < 20; i += 1) pages[`/team/p${i}`] = "<p>x</p>";
    const site = fakeSite(pages);
    const result = await discoverSite("https://acme.co.uk", "acme.co.uk", { fetcher: site.fetcher, sleep: async (ms) => void sleeps.push(ms), maxPages: 5 });
    expect(result.pages.filter((p) => p.outcome === "ok")).toHaveLength(5);
    expect(Math.min(...sleeps)).toBeGreaterThan(3000);
  });

  it("flags a homepage that redirects to another domain", async () => {
    const site = fakeSite({ "/robots.txt": "", "/": `<p>info@newbrand.com</p>` }, "https://www.newbrand.com/");
    const result = await discoverSite("https://acme.co.uk", "acme.co.uk", { fetcher: site.fetcher, sleep: async () => {} });
    expect(result.redirectedTo).toBe("newbrand.com");
    expect(result.genericEmails.map((e) => e.email)).toEqual(["info@newbrand.com"]);
  });

  it("finds only same-site contact/team/about links", () => {
    expect(candidateLinks(home, "https://www.acme.co.uk/", ["acme.co.uk"]).map((l) => [l.url, l.kind])).toEqual([
      ["https://www.acme.co.uk/our-team", "team"],
      ["https://www.acme.co.uk/contact", "contact"],
      ["https://www.acme.co.uk/about-us", "about"],
    ]);
  });
});

describe("contact discovery — CRM comparison", () => {
  const crm = (fullName: string, extra: Partial<CompanyContact> = {}): CompanyContact => ({
    fullName, company: "Acme", jobTitle: null, email: null, mobile: null, country: null, personLinkedInUrl: null, companyLinkedInUrl: null, ...extra,
  });
  const found = (fullName: string, extra: Record<string, unknown> = {}) =>
    ({ fullName, jobTitle: null, email: null, linkedInUrl: null, sourceUrl: SRC, evidence: "team-card", ...extra }) as never;

  it("never replaces existing data: new, adds-email, adds-details or already-in-crm", () => {
    const result = compareWithCrm(
      [
        found("New Person", { email: "new.person@acme.co.uk" }),
        found("Jane Doe", { email: "jane.doe@acme.co.uk", jobTitle: "Sales Director" }),
        found("Tom Brown", { jobTitle: "Head of Partnerships" }),
        found("Ann Lee", { email: "ann.lee@acme.co.uk" }),
        found("Different Name", { linkedInUrl: "https://www.linkedin.com/in/zoe" }),
      ],
      [crm("Jane Doe", { jobTitle: "CEO" }), crm("Tom Brown"), crm("Ann Lee", { email: "ann.lee@acme.co.uk" }), crm("Zoe Ballin", { personLinkedInUrl: "https://linkedin.com/in/zoe/" })]
    );
    expect(result.map((r) => [r.fullName, r.crmStatus, r.fills])).toEqual([
      ["New Person", "new", []],
      ["Jane Doe", "adds-email", ["email"]],
      ["Tom Brown", "adds-details", ["jobTitle"]],
      ["Ann Lee", "already-in-crm", []],
      ["Different Name", "already-in-crm", []],
    ]);
  });
});

describe("contact discovery — import", () => {
  type Row = Record<string, unknown> & { id: string };
  function store(initial: Row[] = []) {
    const rows: Row[] = initial.map((r) => ({ ...r }));
    const companyEmails: Array<Record<string, unknown>> = [];
    let seq = 0;
    const db: DiscoveryStore = {
      exhibitorContact: {
        findMany: async ({ where }) => rows.filter((r) => r.exhibitorId === where.exhibitorId) as never,
        createMany: async ({ data, skipDuplicates }) => {
          let count = 0;
          for (const row of data) {
            if (rows.some((r) => r.exhibitorId === row.exhibitorId && r.source === row.source && r.externalId === row.externalId)) {
              if (skipDuplicates) continue;
              throw new Error("unique");
            }
            rows.push({ ...row, id: `r${++seq}` });
            count += 1;
          }
          return { count };
        },
        update: async ({ where, data }) => Object.assign(rows.find((r) => r.id === where.id)!, data),
      },
      exhibitorCompanyEmail: {
        createMany: async ({ data, skipDuplicates }) => {
          let count = 0;
          for (const row of data) {
            if (companyEmails.some((e) => e.exhibitorId === row.exhibitorId && e.email === row.email)) {
              if (skipDuplicates) continue;
              throw new Error("unique");
            }
            companyEmails.push(row);
            count += 1;
          }
          return { count };
        },
      },
    };
    return { db, rows, companyEmails };
  }
  const person = (fullName: string, extra: Partial<Record<string, unknown>> = {}) =>
    ({ fullName, jobTitle: null, email: null, linkedInUrl: null, sourceUrl: "https://acme.co.uk/team", evidence: "team-card", ...extra }) as never;
  const directory = (fullName: string, email: string | null = null): CompanyContact => ({
    fullName, company: "Acme", jobTitle: null, email, mobile: null, country: "United Kingdom", personLinkedInUrl: null, companyLinkedInUrl: null,
  });

  it("stores published emails unverified, flags missing ones, never sets the company country, and keeps mailboxes apart", async () => {
    const { db, rows, companyEmails } = store();
    const result = await importCompany(db, {
      exhibitorId: "ex1",
      companyName: "Acme Ltd",
      people: [person("Jane Doe", { email: "Jane.Doe@acme.co.uk", jobTitle: "CEO" }), person("Tom Brown", { jobTitle: "CTO" })],
      genericEmails: [{ email: "info@acme.co.uk", type: "generic", sourceUrl: "https://acme.co.uk/contact" }],
      otherContacts: [],
    });
    expect(result).toMatchObject({ created: 2, withEmail: 1, needsEnrichment: 1, companyEmails: 1, preserved: [] });
    expect(rows.find((r) => r.fullName === "Jane Doe")).toMatchObject({
      source: "website", externalId: "email:jane.doe@acme.co.uk", email: "jane.doe@acme.co.uk", emailType: "personal",
      emailStatus: null, country: null, needsEnrichment: false, sourcePage: "https://acme.co.uk/team", companyName: "Acme Ltd",
    });
    expect(rows.find((r) => r.fullName === "Tom Brown")).toMatchObject({ email: null, emailType: null, needsEnrichment: true, externalId: "name:tom brown" });
    expect(companyEmails).toEqual([{ exhibitorId: "ex1", email: "info@acme.co.uk", source: "website", sourcePage: "https://acme.co.uk/contact" }]);
    expect(rows.some((r) => r.email === "info@acme.co.uk")).toBe(false);
  });

  it("preserves people already in the CRM (directory, manual list, Prospeo) without touching them", async () => {
    const { db, rows } = store([{ id: "p1", exhibitorId: "ex1", source: "prospeo", externalId: "x", fullName: "Ann Lee", email: null, personLinkedInUrl: null, jobTitle: null }]);
    const result = await importCompany(db, {
      exhibitorId: "ex1",
      companyName: "Acme",
      people: [person("Marco Bellini", { email: "marco.bellini@acme.co.uk" }), person("Ann Lee", { email: "ann.lee@acme.co.uk", jobTitle: "CFO" }), person("New Person")],
      genericEmails: [],
      otherContacts: [directory("Marco Bellini", "marco.bellini@acme.co.uk")],
    });
    expect(result.created).toBe(1);
    expect(result.preserved.map((p) => p.fullName)).toEqual(["Marco Bellini", "Ann Lee"]);
    expect(rows.find((r) => r.id === "p1")).toMatchObject({ email: null, jobTitle: null }); // Prospeo row untouched
  });

  it("is safe to re-run: no duplicates, and its own rows only gain missing values", async () => {
    const { db, rows, companyEmails } = store();
    const input = {
      exhibitorId: "ex1", companyName: "Acme",
      people: [person("Tom Brown")],
      genericEmails: [{ email: "info@acme.co.uk", type: "generic" as const, sourceUrl: "https://acme.co.uk" }],
      otherContacts: [],
    };
    await importCompany(db, input);
    const again = await importCompany(db, { ...input, people: [person("Tom Brown", { jobTitle: "CTO", email: "tom.brown@acme.co.uk" })] });
    expect(again).toMatchObject({ created: 0, filled: 1, companyEmails: 0 });
    expect(rows).toHaveLength(1);
    expect(companyEmails).toHaveLength(1);
    expect(rows[0]).toMatchObject({ jobTitle: "CTO", email: "tom.brown@acme.co.uk", emailType: "personal", needsEnrichment: false });
    const third = await importCompany(db, { ...input, people: [person("Tom Brown", { jobTitle: "Something else" })] });
    expect(third).toMatchObject({ created: 0, filled: 0 });
    expect(rows[0].jobTitle).toBe("CTO"); // never overwritten
  });
});
