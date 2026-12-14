/**
 * Exact headcount and incorporation year for UK exhibitors, from Companies
 * House — the UK's official company register.
 *
 * Why: the exhibitor profile wants an exact number of employees, and the only
 * public source that states one for a small private company is the company's
 * own statutory accounts. Since 2016 UK small and micro-entity accounts must
 * disclose the average number of employees during the year, and accounts filed
 * electronically are inline XBRL, so the figure is a tagged number
 * (`AverageNumberEmployeesDuringPeriod`) rather than prose to be guessed at.
 *
 * Matching is the risky step — a register of five million companies has a
 * "Purple Ltd" that is not Purple the WiFi company — so a company is linked
 * only when:
 *   - its own website prints the registration number (strongest), or
 *   - the exhibitor's name is a legal name ("… Ltd", "… Limited", "… plc")
 *     equal to exactly one active register entry, or
 *   - the register name equals the exhibitor name and the company's website
 *     prints that registered name.
 * Anything else stays unmatched, and the card keeps whatever it had.
 *
 * Pure functions only; scripts/enrich-exhibitor-headcount.mjs does the fetching.
 */

/* -------------------------------------------------------------------------- */
/* Registration numbers printed on a company's own website                    */
/* -------------------------------------------------------------------------- */

/**
 * "Company No. 09655303", "Registered in England and Wales No: 3263172",
 * "Company registration number SC123456". The prefix forms (SC Scotland, NI
 * Northern Ireland, OC LLPs) are kept; plain numbers are padded to eight
 * digits, which is how the register writes them.
 */
const NUMBER_CONTEXT =
  /\b(?:company|registration|registered|reg\.?|companies\s+house|crn)\b[^0-9]{0,60}?\b((?:SC|NI|OC|SO|NC|R0)?\s?\d{6,8})\b/gi;

export function normalizeCompanyNumber(raw: string): string | null {
  const compact = raw.replace(/\s+/g, '').toUpperCase();
  const prefixed = compact.match(/^(SC|NI|OC|SO|NC|R0)(\d{4,6})$/);
  if (prefixed) return prefixed[1] + prefixed[2].padStart(6, '0');
  if (/^\d{6,8}$/.test(compact)) return compact.padStart(8, '0');
  return null;
}

/**
 * Registration numbers the page states, in order of appearance, deduplicated.
 * VAT numbers ("VAT Reg No 123 4567 89") are nine digits and grouped, so the
 * six-to-eight digit window and the word boundary keep them out.
 */
export function extractCompanyNumbers(text: string): string[] {
  const found: string[] = [];
  NUMBER_CONTEXT.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUMBER_CONTEXT.exec(text))) {
    const window = text.slice(Math.max(0, match.index), match.index + match[0].length);
    if (/\bvat\b/i.test(window)) continue;
    const number = normalizeCompanyNumber(match[1]);
    if (number && !found.includes(number)) found.push(number);
  }
  return found;
}

/* -------------------------------------------------------------------------- */
/* Names                                                                       */
/* -------------------------------------------------------------------------- */

const LEGAL_SUFFIX = /\b(limited|ltd|plc|llp|cic|l\.?t\.?d\.?)\.?$/i;

export function hasLegalSuffix(name: string): boolean {
  return LEGAL_SUFFIX.test(name.trim().replace(/[.,]+$/, ''));
}

/**
 * Lower-case, "&" read as "and", punctuation dropped, and one trailing legal
 * form removed — "Crick Software Ltd" and "CRICK SOFTWARE LIMITED" are the same
 * register entry. Nothing else is dropped: "Exa" and "Exa Networks" are
 * different companies, and so are "Acme" and "Acme UK".
 */
export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[''`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+(limited|ltd|plc|llp|cic|l t d)$/, '')
    .trim();
}

export function sameCompanyName(a: string, b: string): boolean {
  const left = normalizeCompanyName(a);
  return left.length > 0 && left === normalizeCompanyName(b);
}

/**
 * A number printed on a website is the company's own claim, but a footer can
 * also credit the agency that built the site ("Website by Pixel Ltd, company
 * no. …"). So the register name must share a distinctive word with the
 * exhibitor name or the website's domain before the number is trusted.
 */
const GENERIC_WORDS = new Set([
  'the', 'and', 'of', 'uk', 'group', 'holdings', 'services', 'solutions', 'systems',
  'technology', 'technologies', 'education', 'educational', 'international', 'global',
  'software', 'digital', 'learning', 'company', 'co', 'trading', 'enterprises', 'europe',
]);

function distinctiveWords(value: string): string[] {
  return normalizeCompanyName(value)
    .split(' ')
    .filter((word) => word.length >= 3 && !GENERIC_WORDS.has(word));
}

export function registerNameFits(registerName: string, exhibitorName: string, websiteHost: string | null): boolean {
  const register = distinctiveWords(registerName);
  if (!register.length) return false;
  const exhibitor = new Set(distinctiveWords(exhibitorName));
  if (register.some((word) => exhibitor.has(word))) return true;
  const brand = (websiteHost ?? '').toLowerCase().replace(/^www\./, '').split('.')[0].replace(/[^a-z0-9]/g, '');
  if (brand.length < 3) return false;
  const squashed = register.join('');
  return squashed.includes(brand) || register.some((word) => brand.includes(word) && word.length >= 4);
}

/* -------------------------------------------------------------------------- */
/* Companies House pages                                                       */
/* -------------------------------------------------------------------------- */

function stripTags(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type RegisterSearchHit = { number: string; name: string; active: boolean };

/** Rows of a find-and-update.company-information.service.gov.uk search page. */
export function parseSearchResults(html: string): RegisterSearchHit[] {
  const hits: RegisterSearchHit[] = [];
  const items = html.split(/<li\b[^>]*class="[^"]*type-company[^"]*"/i).slice(1);
  for (const item of items) {
    const link = item.match(/<a[^>]*href="\/company\/([0-9A-Z]{8})"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const text = stripTags(item);
    hits.push({
      number: link[1],
      name: stripTags(link[2]),
      active: !/\b(dissolved|liquidation|closed|converted)\b/i.test(text),
    });
  }
  // Fallback for a page whose list markup changed: bare links, status unknown.
  if (!hits.length) {
    for (const m of Array.from(html.matchAll(/<a[^>]*href="\/company\/([0-9A-Z]{8})"[^>]*>([\s\S]*?)<\/a>/gi))) {
      hits.push({ number: m[1], name: stripTags(m[2]), active: true });
    }
  }
  return hits;
}

export type RegisterProfile = {
  name: string | null;
  status: string | null;
  incorporatedOn: string | null;
  incorporatedYear: string | null;
};

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** A company overview page: registered name, status, incorporation date. */
export function parseCompanyProfile(html: string): RegisterProfile {
  const name = stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') || null;
  const text = stripTags(html);
  const status = text.match(/Company status\s+([A-Za-z -]+?)\s+(?:Company type|Incorporated|Dissolved|$)/i)?.[1]?.trim() ?? null;
  const inc = text.match(/Incorporated on\s+(\d{1,2}) (\w+) (\d{4})/i);
  let incorporatedOn: string | null = null;
  if (inc && MONTHS.includes(inc[2].toLowerCase())) {
    const month = String(MONTHS.indexOf(inc[2].toLowerCase()) + 1).padStart(2, '0');
    incorporatedOn = `${inc[3]}-${month}-${inc[1].padStart(2, '0')}`;
  }
  return { name, status, incorporatedOn, incorporatedYear: inc ? inc[3] : null };
}

/** Accounts documents listed on a filing-history page, newest first, inline XBRL only. */
export function parseAccountsDocuments(html: string): Array<{ href: string; description: string }> {
  const docs: Array<{ href: string; description: string }> = [];
  const rows = html.split(/<tr\b/i).slice(1);
  for (const row of rows) {
    const href = row.match(/href="([^"]*document\?format=xhtml[^"]*)"/i)?.[1];
    if (!href) continue;
    docs.push({ href: href.replace(/&amp;/g, '&'), description: stripTags(row).slice(0, 200) });
  }
  return docs;
}

/* -------------------------------------------------------------------------- */
/* Inline XBRL accounts                                                        */
/* -------------------------------------------------------------------------- */

export type AverageEmployees = { count: number; periodEnd: string | null };

/**
 * The average number of employees for the latest period an accounts document
 * reports. Accounts tag both the current and the comparative year, so the
 * value whose context ends latest wins. A dormant company's zero is returned
 * as zero and left to the caller, which ignores it — "0 employees" usually
 * means directors only, not an empty company worth showing.
 */
export function parseAverageEmployees(xhtml: string): AverageEmployees | null {
  const contexts = new Map<string, string>();
  for (const m of Array.from(xhtml.matchAll(/<xbrli:context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/xbrli:context>/gi))) {
    const end = m[2].match(/<xbrli:(?:endDate|instant)>\s*([\d-]{10})\s*</i)?.[1];
    if (end) contexts.set(m[1], end);
  }

  let best: AverageEmployees | null = null;
  const facts = xhtml.matchAll(
    /<ix:nonFraction\b([^>]*\bname="[^"]*:AverageNumberEmployeesDuringPeriod"[^>]*)>([\s\S]*?)<\/ix:nonFraction>/gi
  );
  for (const m of Array.from(facts)) {
    const attrs = m[1];
    const raw = stripTags(m[2]).replace(/[,\s]/g, '');
    if (!/^\d+(\.\d+)?$/.test(raw) && raw !== '-') continue;
    // Some filing software tags headcounts with scale="-2" (as if 39 meant
    // 0.39 people). A headcount is never a fraction, so a negative scale is
    // ignored and the figure printed in the accounts is taken as written.
    const scale = Math.max(0, Number(attrs.match(/\bscale="(-?\d+)"/i)?.[1] ?? 0));
    const value = raw === '-' ? 0 : Math.round(Number(raw) * 10 ** scale);
    const contextRef = attrs.match(/\bcontextRef="([^"]+)"/i)?.[1] ?? '';
    const periodEnd = contexts.get(contextRef) ?? null;
    if (!best || (periodEnd && (!best.periodEnd || periodEnd > best.periodEnd))) {
      best = { count: value, periodEnd };
    }
  }
  return best;
}

/* -------------------------------------------------------------------------- */
/* Exact counts already stored as evidence                                     */
/* -------------------------------------------------------------------------- */

/**
 * An exact headcount from a phrase the site pass already stored, or null when
 * the phrase is a bound rather than a number ("over 50", "50+", "around 200").
 * "numberOfEmployees: 20" (schema.org) and "a team of 14" are exact.
 */
export function exactCountFromEvidence(said: string): number | null {
  if (/\b(over|more than|almost|nearly|around|approximately|approx|about|up to|under|less than|fewer than|circa|c\.)\b|\+/i.test(said)) {
    return null;
  }
  const jsonLd = said.match(/numberOfEmployees:\s*(\d[\d,]*)\s*$/i);
  if (jsonLd) return Number(jsonLd[1].replace(/,/g, ''));
  const phrase = said.match(
    /\b(?:team|staff|workforce)\s+of\s+(\d[\d,]{0,6})\b|\b(\d[\d,]{0,6})\s+(?:people|employees|staff|professionals|specialists|team members)\b/i
  );
  const raw = phrase?.[1] ?? phrase?.[2];
  if (!raw) return null;
  const count = Number(raw.replace(/,/g, ''));
  return Number.isFinite(count) && count > 0 ? count : null;
}

/**
 * The registered office address on a company overview page
 * (`<span id="roa-address">Unit 28, 46 The Calls, Leeds, England, LS2 7EY</span>`),
 * exactly as the register prints it. Null when the page has none.
 */
export function parseRegisteredOffice(html: string): string | null {
  const raw = html.match(/id="roa-address"[^>]*>([\s\S]*?)<\/span>/i)?.[1];
  const text = raw ? stripTags(raw).replace(/\s+/g, ' ').trim() : '';
  return text || null;
}
