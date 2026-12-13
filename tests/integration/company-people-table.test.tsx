import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyPeopleTable } from "@/components/crm/company-people-table";
import type { CompanyContactView } from "@/lib/companies/company-contacts";
import { COMPANY_PEOPLE_PREVIEW, companyPeopleHref, exhibitorProfileHref, readCompanyPeopleFilter } from "@/lib/people/company-people-link";

const base: CompanyContactView = {
  fullName: "",
  company: "Acme",
  jobTitle: "Engineer",
  email: null,
  mobile: null,
  country: "United Kingdom",
  personLinkedInUrl: null,
  companyLinkedInUrl: "https://www.linkedin.com/company/acme/",
};

/** Class lists of the icon buttons (anchors and inert spans) inside the Contact LinkedIn cell of each row. */
function contactIconClasses(html: string): string[][] {
  // Array.from + [\s\S] rather than spread + the `s` flag: tsconfig sets no target.
  const rows = Array.from(html.matchAll(/<tr class="h-\[63px\][^"]*">([\s\S]*?)<\/tr>/g), (m) => m[1]);
  return rows.map((row) => {
    const cells = Array.from(row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g), (m) => m[1]);
    const contactCell = cells[1];
    return Array.from(contactCell.matchAll(/<(?:a|span)[^>]*class="([^"]*size-9[^"]*)"/g), (m) => m[1]);
  });
}

const withoutCursor = (cls: string) =>
  cls
    .split(/\s+/)
    .filter((c) => !c.startsWith("cursor-"))
    .sort()
    .join(" ");

describe("company people table icons", () => {
  it("draws the contact LinkedIn and paper-plane identically whether or not a link or email exists", () => {
    const html = renderToStaticMarkup(
      <CompanyPeopleTable
        alwaysShowIcons
        contacts={[
          {
            ...base,
            fullName: "Revealed Person",
            email: { state: "revealed", email: "revealed@acme.com" },
            personLinkedInUrl: "https://www.linkedin.com/in/revealed-person",
          },
          { ...base, fullName: "Hidden Person" },
        ]}
      />
    );
    const [revealed, hidden] = contactIconClasses(html);
    expect(revealed).toHaveLength(2); // LinkedIn + paper-plane
    expect(hidden).toHaveLength(2);
    // Same colour/border/background/opacity classes; only the cursor differs.
    expect(revealed.map(withoutCursor)).toEqual(hidden.map(withoutCursor));
    for (const cls of [...revealed, ...hidden]) {
      expect(cls).not.toMatch(/hover:|opacity-|text-slate-400|text-slate-500/);
    }
    // Contact LinkedIn is the official LinkedIn blue on both rows.
    expect(revealed[0]).toContain("text-[#0A66C2]");
    expect(hidden[0]).toContain("text-[#0A66C2]");
    // No status → "-"; this table has no emailStatus, so no "Not revealed" text.
    expect(html).not.toContain("Not revealed");
    // The linked row is still a real link; the other is not.
    expect(html).toContain('href="https://www.linkedin.com/in/revealed-person"');
    expect(html).toContain('aria-disabled="true"');
  });

  it("says 'Not revealed' for a verified-but-unrevealed email/mobile and '-' for unavailable", () => {
    const html = renderToStaticMarkup(
      <CompanyPeopleTable
        contacts={[{ ...base, fullName: "Prospeo Person", emailStatus: "VERIFIED", mobileStatus: "UNAVAILABLE" }]}
      />
    );
    const cells = Array.from(html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g), (m) => m[1]);
    expect(cells[5]).toContain("Not revealed"); // Email ID
    expect(cells[6]).not.toContain("Not revealed"); // Mobile Number
    expect(cells[6]).toContain("-");
  });

  it("renders a masked email with a Reveal button and never the address itself", () => {
    const html = renderToStaticMarkup(
      <CompanyPeopleTable
        contacts={[
          {
            ...base,
            fullName: "Masked Person",
            email: { state: "masked", masked: "i******@4matrix.com", token: "r1.opaque" },
            mailtoMessaging: true,
          },
        ]}
      />
    );
    const cells = Array.from(html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g), (m) => m[1]);
    expect(cells[5]).toContain("i******@4matrix.com");
    expect(cells[5]).toContain("Reveal");
    expect(html).not.toContain("mailto:");
  });

  it("renders a revealed email as a mailto link with a copy button, and arms the mailto paper-plane", () => {
    const html = renderToStaticMarkup(
      <CompanyPeopleTable
        alwaysShowIcons
        contacts={[
          {
            ...base,
            fullName: "Open Person",
            email: { state: "revealed", email: "indrani@4matrix.com" },
            mailtoMessaging: true,
          },
        ]}
      />
    );
    expect(html).toContain('href="mailto:indrani@4matrix.com"');
    expect(html).toContain("Copy indrani@4matrix.com");
    expect(html).toContain('aria-label="Email Open Person"');
  });

  it("never renders a dead Reveal button — not without a token, not without the provider", () => {
    const html = renderToStaticMarkup(
      <CompanyPeopleTable
        contacts={[
          { ...base, fullName: "Stale Row", email: { state: "masked", masked: "s******@acme.com", token: null } },
          { ...base, fullName: "With Token", email: { state: "masked", masked: "w******@acme.com", token: "r1.x" } },
        ]}
      />
    );
    const reveals = Array.from(html.matchAll(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Reveal<\/button>/g), (m) => m[0]);
    expect(reveals).toHaveLength(2);
    for (const button of reveals) expect(button).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(html).toContain("Reload to reveal this email");
    expect(html).not.toMatch(/workspace/i);
  });

  const many = (n: number): CompanyContactView[] =>
    Array.from({ length: n }, (_, i) => ({
      ...base,
      fullName: `Person ${i + 1}`,
      email: { state: "masked" as const, masked: `p******@acme.com`, token: `r1.t${i}` },
    }));
  const rowCount = (html: string) => (html.match(/<tr class="h-\[63px\]/g) ?? []).length;

  it("shows the first 5 contacts and a 'View more (N total)' link to the filtered People page", () => {
    const href = companyPeopleHref("ex_1", "Aresline");
    const html = renderToStaticMarkup(
      <CompanyPeopleTable contacts={many(25)} limit={COMPANY_PEOPLE_PREVIEW} viewMoreHref={href} />
    );
    expect(rowCount(html)).toBe(5);
    expect(html).toContain("Person 5");
    expect(html).not.toContain("Person 6");
    expect(html).toContain("View more (25 total)");
    expect(html).toContain(`href="${href.replace(/&/g, "&amp;")}"`);
  });

  it("has no View more link at 5 contacts or fewer", () => {
    for (const n of [1, 5]) {
      const html = renderToStaticMarkup(
        <CompanyPeopleTable contacts={many(n)} limit={COMPANY_PEOPLE_PREVIEW} viewMoreHref="/app/people?exhibitorId=x" />
      );
      expect(rowCount(html)).toBe(n);
      expect(html).not.toContain("View more");
    }
  });

  it("shows every contact when no limit is given (the filtered People page)", () => {
    const html = renderToStaticMarkup(<CompanyPeopleTable contacts={many(25)} />);
    expect(rowCount(html)).toBe(25);
    expect(html).not.toContain("View more");
  });
});

describe("company people link", () => {
  it("round-trips the exhibitor id and display name, without using the discovery 'company' filter", () => {
    const href = companyPeopleHref("ex 1/2", "Aresline & Co");
    expect(href.startsWith("/app/people?")).toBe(true);
    const params = new URLSearchParams(href.split("?")[1]);
    expect(params.has("company")).toBe(false);
    expect(readCompanyPeopleFilter(params)).toEqual({ exhibitorId: "ex 1/2", companyName: "Aresline & Co" });
  });

  it("ignores a missing or oversized id", () => {
    expect(readCompanyPeopleFilter(new URLSearchParams("company=Aresline"))).toBeNull();
    expect(readCompanyPeopleFilter(new URLSearchParams(`exhibitorId=${"x".repeat(101)}`))).toBeNull();
    expect(readCompanyPeopleFilter(null)).toBeNull();
  });
});

describe("company name links to the exhibitor details page", () => {
  it("builds the profile route from the exhibitor id, not the name", () => {
    expect(exhibitorProfileHref("cmx123abc", "Acme Learning Ltd")).toBe("/app/companies/acme-learning-ltd?source=bett&exhibitorId=cmx123abc");
    expect(exhibitorProfileHref("1d6478eb-a9a3-4569-8c4e-d90dabd980d7", null)).toBe(
      "/app/companies/exhibitor?source=bett&exhibitorId=1d6478eb-a9a3-4569-8c4e-d90dabd980d7"
    );
  });

  it("gives no link for a missing or malformed id", () => {
    for (const bad of [null, undefined, "", "   ", "a/b", "x?y=1", "a".repeat(101)]) expect(exhibitorProfileHref(bad, "Acme")).toBeNull();
  });

  it("renders every company name as a keyboard-focusable link when a target is given", () => {
    const html = renderToStaticMarkup(
      <CompanyPeopleTable
        contacts={[{ ...base, fullName: "Jane Doe" }, { ...base, fullName: "Sam Roe", company: "Acme Group" }]}
        companyHref="/app/companies/acme?source=bett&exhibitorId=cmx1"
      />
    );
    const links = Array.from(html.matchAll(/<a [^>]*href="\/app\/companies\/acme\?source=bett&amp;exhibitorId=cmx1"[^>]*>([^<]*)<\/a>/g), (m) => m[1]);
    expect(links).toEqual(["Acme", "Acme Group"]);
    expect(html).not.toMatch(/title="Open [^"]*"[^>]*target=/); // same tab
    expect(html).toMatch(/title="Open Acme"[^>]*class="[^"]*focus-visible:ring-2/);
  });

  it("keeps the company as plain text without a target (the company's own profile)", () => {
    const html = renderToStaticMarkup(<CompanyPeopleTable contacts={[{ ...base, fullName: "Jane Doe" }]} />);
    expect(html).not.toContain("/app/companies/");
    expect(html).toContain(">Acme<");
  });
});
