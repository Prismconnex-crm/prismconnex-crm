/**
 * Pure rules for the Leads page company search: SQL construction over the
 * shared Companies dataset ("DiscoveryCompany" + stored "CompanyContact"
 * people), duplicate keys, and result shaping. No database access here, so
 * the whole module is node-testable.
 */

/**
 * One searchable text per company. It must stay byte-identical to the index
 * expression in prisma/migrations/20261212180000_lead_company_search_index,
 * or Postgres cannot use that index. Phone digits are included separately so
 * "+91 80-1234" finds "918012345678" when typed as digits.
 */
export const COMPANY_SEARCH_TEXT = `(coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(website, '') || ' ' || coalesce(domain, '') || ' ' || coalesce(phone, '') || ' ' || regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') || ' ' || coalesce(headquarters, '') || ' ' || coalesce(region, '') || ' ' || coalesce(category, ''))`;

/** Upper bound of candidate rows per branch before ranking. */
export const CANDIDATE_LIMIT = 200;

/** Escapes LIKE wildcards so a typed "%" or "_" is matched literally. */
export function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** "+91 (80) 1234-5678" → "918012345678" when the input is a phone number, else null. */
export function phoneDigits(q: string): string | null {
    if (!/^[\d\s()+.\-]+$/.test(q)) return null;
    const digits = q.replace(/\D/g, "");
    return digits.length >= 4 ? digits : null;
}

export type CompanySearchSql = { sql: string; params: Array<string | number> };

/**
 * Three candidate branches, each capped and index-backed:
 *  1. name prefix  — idx_discovery_name_lower_pattern (best matches first)
 *  2. any field    — trigram index on COMPANY_SEARCH_TEXT
 *  3. contact person name / email / phone / title in "CompanyContact"
 * then ranked: exact name, name prefix, contact hit, engagement score.
 * One extra row is fetched so the caller knows whether more exist.
 */
export function buildCompanySearchSql(q: string, limit: number, offset: number): CompanySearchSql {
    const term = q.trim();
    const lower = term.toLowerCase();
    const digits = phoneDigits(term);
    const anywhere = `%${escapeLike(digits ?? term)}%`;
    const contactTerm = `%${escapeLike(term)}%`;
    const prefix = `${escapeLike(lower)}%`;

    const sql = `
WITH by_name AS (
  SELECT id FROM "DiscoveryCompany" WHERE lower(name) LIKE $3 LIMIT ${CANDIDATE_LIMIT}
), by_text AS (
  SELECT id FROM "DiscoveryCompany" WHERE ${COMPANY_SEARCH_TEXT} ILIKE $1 LIMIT ${CANDIDATE_LIMIT}
), by_contact AS (
  SELECT "companyId" AS id, min("fullName") AS "contactName"
    FROM "CompanyContact"
   WHERE "fullName" ILIKE $4 OR coalesce(email, '') ILIKE $4 OR coalesce(phone, '') ILIKE $4 OR coalesce("jobTitle", '') ILIKE $4
   GROUP BY "companyId"
   LIMIT ${CANDIDATE_LIMIT}
), hits AS (
  SELECT id FROM by_name UNION SELECT id FROM by_text UNION SELECT id FROM by_contact
)
SELECT d.id, d.name, d.category, d.domain, d.website, d.headquarters, d.region, d.email, d.phone, d.tags,
       c."contactName"
  FROM hits h
  JOIN "DiscoveryCompany" d ON d.id = h.id
  LEFT JOIN by_contact c ON c.id = d.id
 ORDER BY (lower(d.name) = $2) DESC,
          (lower(d.name) LIKE $3) DESC,
          (c.id IS NOT NULL) DESC,
          d."engagementScore" DESC NULLS LAST,
          d."rowCursor" DESC
 LIMIT ${Math.trunc(limit) + 1} OFFSET ${Math.trunc(offset)}`;

    return { sql, params: [anywhere, lower, prefix, contactTerm] };
}

export type CompanySearchRow = {
    id: string;
    name: string;
    category: string | null;
    domain: string | null;
    website: string | null;
    headquarters: string | null;
    region: string | null;
    email: string | null;
    phone: string | null;
    tags: string | null;
    contactName: string | null;
};

/**
 * The name as the Companies page shows it: seeded rows carry a numeric suffix
 * that formatCompany strips, but exhibitor imports keep their real name.
 */
export function displayCompanyName(row: Pick<CompanySearchRow, "name" | "tags">): string {
    const exhibitor = (row.tags ?? "").split(",").some((tag) => tag.trim().toLowerCase().startsWith("exhibitor:"));
    return exhibitor ? row.name : row.name.replace(/\s+\d+$/, "");
}

export function formatIndustry(category: string | null): string | null {
    const value = category?.trim();
    return value ? value.replace(/\b\w/g, (letter) => letter.toUpperCase()) : null;
}

export function formatLocation(row: Pick<CompanySearchRow, "headquarters" | "region">): string | null {
    const parts = [row.headquarters?.trim(), row.region?.trim()].filter((part): part is string => Boolean(part));
    // "Bengaluru, India" + "Asia" reads fine; avoid "India, India".
    const unique = parts.filter((part, index) => !parts.slice(0, index).some((earlier) => earlier.includes(part)));
    return unique.length ? unique.join(" · ") : null;
}

/** What made a row match, for the result line. */
export function describeMatch(row: CompanySearchRow, q: string): string {
    const needle = q.trim().toLowerCase();
    const digits = phoneDigits(q);
    const has = (value: string | null) => Boolean(value && value.toLowerCase().includes(needle));
    if (has(row.name)) return "Company name";
    if (row.contactName) return `Contact: ${row.contactName}`;
    if (has(row.email)) return "Email";
    if (has(row.website) || has(row.domain)) return "Website";
    if (has(row.phone) || (digits && (row.phone ?? "").replace(/\D/g, "").includes(digits))) return "Phone";
    if (has(row.category)) return "Industry";
    if (has(row.headquarters) || has(row.region)) return "Location";
    return "Company details";
}

/** Case- and spacing-insensitive key, matching lower(trim()) in SQL closely enough for dedup. */
export function normalizeKey(value: string | null | undefined): string {
    return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Favicon of the company's live site, as the Companies page uses. Seeded rows
 * have generated domains with long numeric runs; those get initials instead.
 */
export function companyLogoUrl(domain: string | null | undefined): string | null {
    const value = domain?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!value || /\d{4,}/.test(value) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(value)) return null;
    return `https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${value}&size=64`;
}

/** An https link for a stored website or domain, or null. */
export function websiteHref(website: string | null, domain: string | null): string | null {
    const raw = (website || domain || "").trim();
    if (!raw) return null;
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
        const parsed = new URL(url);
        return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
    } catch {
        return null;
    }
}
