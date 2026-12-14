/**
 * Founding year and employee range for a trade-show exhibitor, read from the
 * company's OWN website.
 *
 * Why this exists: the BETT directory publishes neither field, and the
 * DiscoveryCompany rows these exhibitors match to hold `founded` for none of
 * them and `employeeRange` for two. So both summary cards on the exhibitor
 * profile read "Not available" for every one of 316 companies. The company's
 * own site is the only first-party source available, which is where these
 * rules look.
 *
 * Same contract as lib/events/industry.ts, and for the same reason: nothing is
 * inferred, every answer carries the phrase that produced it, and a company
 * whose own copy is unclear stays null rather than being guessed at. A wrong
 * founding year or headcount is worse than a blank one — someone choosing who
 * to meet would act on it.
 *
 * Confidence is explicit in the result's `source`:
 *   "jsonld:<domain>"  schema.org Organization markup — the company stated it
 *                      as structured data, the strongest evidence a site gives
 *   "text:<domain>"    a sentence in the company's own copy matched a rule
 * The caller stores it alongside the value, so any row can be audited later
 * without re-fetching anything.
 */

/**
 * The buckets DiscoveryCompany.employeeRange already uses, smallest first.
 * Reusing that vocabulary keeps one scale across the app: a reader comparing
 * an exhibitor against a catalog company is comparing like with like, and the
 * existing filter rail keeps working if these rows are ever surfaced there.
 */
export const EMPLOYEE_BUCKETS = [
  { label: '1-10', min: 1, max: 10 },
  { label: '11-20', min: 11, max: 20 },
  { label: '21-50', min: 21, max: 50 },
  { label: '51-100', min: 51, max: 100 },
  { label: '101-200', min: 101, max: 200 },
  { label: '201-500', min: 201, max: 500 },
  { label: '501-1000', min: 501, max: 1000 },
  { label: '1001-2000', min: 1001, max: 2000 },
  { label: '2001-5000', min: 2001, max: 5000 },
  { label: '5001-10000', min: 5001, max: 10000 },
  { label: '10001+', min: 10001, max: Number.POSITIVE_INFINITY },
] as const;

export type FirmographicsResult = {
  founded: string | null;
  /** The phrase that decided `founded`, verbatim and trimmed. */
  foundedEvidence: string | null;
  employeeRange: string | null;
  /** The phrase that decided `employeeRange`, verbatim and trimmed. */
  employeeEvidence: string | null;
  /** "jsonld" | "text" — the strongest kind of evidence used, or null. */
  kind: 'jsonld' | 'text' | null;
};

const EMPTY: FirmographicsResult = {
  founded: null,
  foundedEvidence: null,
  employeeRange: null,
  employeeEvidence: null,
  kind: null,
};

/**
 * A year is only plausible as a founding year inside this window. The upper
 * bound is the current year because a company cannot have been founded after
 * today; the lower bound keeps a street address ("1600 Pennsylvania") and a
 * stray product code from being read as a date.
 */
const EARLIEST_FOUNDING_YEAR = 1600;

function currentYear(): number {
  return new Date().getFullYear();
}

function plausibleYear(value: number): boolean {
  return Number.isInteger(value) && value >= EARLIEST_FOUNDING_YEAR && value <= currentYear();
}

export function employeeBucket(count: number): string | null {
  if (!Number.isFinite(count) || count < 1) return null;
  const bucket = EMPLOYEE_BUCKETS.find((entry) => count >= entry.min && count <= entry.max);
  return bucket?.label ?? null;
}

/** "1,200" and "1 200" are the same number to a reader; make them the same here. */
function toCount(raw: string): number {
  return Number(raw.replace(/[\s,.' ]/g, ''));
}

/* -------------------------------------------------------------------------- */
/* HTML → text                                                                 */
/* -------------------------------------------------------------------------- */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  rsquo: "'",
  lsquo: "'",
};

export function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match);
}

/**
 * Visible copy only. Script and style bodies are dropped first — a bundled
 * JS chunk is full of four-digit numbers, and one of them matching /since \d{4}/
 * inside minified code would be evidence of nothing.
 */
export function visibleText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/* -------------------------------------------------------------------------- */
/* schema.org Organization                                                     */
/* -------------------------------------------------------------------------- */

type JsonLdHit = {
  founded: string | null;
  foundedEvidence: string | null;
  employeeRange: string | null;
  employeeEvidence: string | null;
};

function walkJsonLd(node: unknown, visit: (value: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walkJsonLd(item, visit);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const record = node as Record<string, unknown>;
  visit(record);
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') walkJsonLd(value, visit);
  }
}

function typeIncludesOrganization(value: unknown): boolean {
  const types = Array.isArray(value) ? value : [value];
  return types.some(
    (entry) =>
      typeof entry === 'string' &&
      /(^|\/)(Organization|Corporation|LocalBusiness|EducationalOrganization|NGO|OnlineBusiness)$/i.test(
        entry
      )
  );
}

/**
 * numberOfEmployees is either a bare number, a string, or a QuantitativeValue
 * with `value`, or `minValue`/`maxValue`. A range is mapped from its lower
 * bound: "50-200 employees" belongs in the bucket that holds 50, because
 * claiming the larger bucket would overstate the company.
 */
function employeesFromJsonLd(raw: unknown): { count: number; evidence: string } | null {
  if (typeof raw === 'number' && raw >= 1) {
    return { count: raw, evidence: `numberOfEmployees: ${raw}` };
  }
  if (typeof raw === 'string') {
    const digits = raw.match(/\d[\d\s,.' ]*/);
    if (!digits) return null;
    const count = toCount(digits[0]);
    return count >= 1 ? { count, evidence: `numberOfEmployees: ${raw.trim()}` } : null;
  }
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    const candidate = record.value ?? record.minValue ?? record.maxValue;
    if (candidate === undefined) return null;
    const inner = employeesFromJsonLd(candidate);
    if (!inner) return null;
    return { count: inner.count, evidence: `numberOfEmployees: ${inner.count}` };
  }
  return null;
}

export function readJsonLd(html: string): JsonLdHit {
  const empty: JsonLdHit = {
    founded: null,
    foundedEvidence: null,
    employeeRange: null,
    employeeEvidence: null,
  };

  const blocks = html.match(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  if (!blocks) return empty;

  const result = { ...empty };

  for (const block of blocks) {
    const body = block.replace(/^<script\b[^>]*>/i, '').replace(/<\/script>$/i, '');
    let parsed: unknown;
    try {
      parsed = JSON.parse(decodeEntities(body));
    } catch {
      // A malformed block is skipped, not repaired. Half-parsed markup is a
      // worse source than the page's own sentences.
      continue;
    }

    walkJsonLd(parsed, (node) => {
      if (!typeIncludesOrganization(node['@type'])) return;

      if (!result.founded) {
        const raw = node.foundingDate ?? node.dateFounded ?? node.foundingYear;
        if (typeof raw === 'string' || typeof raw === 'number') {
          const year = Number(String(raw).match(/\b(\d{4})\b/)?.[1]);
          if (plausibleYear(year)) {
            result.founded = String(year);
            result.foundedEvidence = `foundingDate: ${String(raw).trim()}`;
          }
        }
      }

      if (!result.employeeRange) {
        const hit = employeesFromJsonLd(node.numberOfEmployees);
        const bucket = hit ? employeeBucket(hit.count) : null;
        if (hit && bucket) {
          result.employeeRange = bucket;
          result.employeeEvidence = hit.evidence;
        }
      }
    });
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Sentences                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Phrases that state a founding year. Ordered strongest first: "founded in
 * 1998" says it outright, while "since 1998" is the same claim in marketing
 * voice and is accepted only when nothing stronger was found.
 *
 * Each pattern captures the year in group 1 so one loop can read them all.
 */
const FOUNDED_PATTERNS: Array<{ re: RegExp; strength: number }> = [
  { re: /\b(?:founded|established|incorporated|formed|launched|started)\s+(?:in\s+|back\s+in\s+)?((?:1[6-9]|20)\d{2})\b/gi, strength: 3 },
  { re: /\b(?:est|estd|founded|established)\.?\s*[:–-]?\s*((?:1[6-9]|20)\d{2})\b/gi, strength: 3 },
  { re: /\bfounding\s+year\s*[:–-]?\s*((?:1[6-9]|20)\d{2})\b/gi, strength: 3 },
  { re: /\b(?:we|company|business|firm|it)\s+(?:was|were)\s+(?:founded|established|formed|born|created)\s+(?:in\s+)?((?:1[6-9]|20)\d{2})\b/gi, strength: 3 },
  { re: /\b(?:since|serving\s+(?:schools|customers|clients|the\s+\w+)\s+since|trading\s+since|operating\s+since|in\s+business\s+since)\s+((?:1[6-9]|20)\d{2})\b/gi, strength: 2 },
  { re: /\b((?:1[6-9]|20)\d{2})\s*[–-]\s*(?:present|today|now)\b/gi, strength: 1 },
];

/**
 * Phrases that state a headcount. "Team of 12" and "12 employees" are the same
 * claim; "over 500" and "500+" raise the floor, so the bucket is read from the
 * stated number either way — a company saying "over 500" is at least 501 only
 * in pedantry, and 500 lands in the same bucket.
 */
const EMPLOYEE_PATTERNS: Array<{ re: RegExp; group: number }> = [
  // Nouns that can only mean staff. "people" is deliberately absent here:
  // Airia's homepage says "2 people are using 2 AI apps you haven't onboarded",
  // which the first version read as a two-person company. "People" counts only
  // with team/staff/workforce standing beside it — the rule below.
  { re: /\b(?:over|more\s+than|in\s+excess\s+of|around|approximately|some|nearly|about)?\s*(\d[\d\s,.']{0,9})\+?\s*(?:full[-\s]?time\s+|permanent\s+)?(?:employees|staff\s+members|colleagues|team\s+members)\b/gi, group: 1 },
  { re: /\b(?:team|staff|workforce|headcount)\b[^.!?]{0,25}?\b(\d[\d\s,.']{0,9})\+?\s*(?:people|employees|professionals|specialists|engineers)\b/gi, group: 1 },
  { re: /\b(?:team|workforce|staff|company)\s+of\s+(?:over\s+|more\s+than\s+|around\s+|approximately\s+|nearly\s+|about\s+)?(\d[\d\s,.']{0,9})\+?\b/gi, group: 1 },
  { re: /\bwe\s+(?:employ|are)\s+(?:over\s+|more\s+than\s+|around\s+|approximately\s+|nearly\s+|about\s+)?(\d[\d\s,.']{0,9})\+?\s*(?:employees|staff|people|colleagues)\b/gi, group: 1 },
  { re: /\b(?:employees|headcount|team\s+size|company\s+size)\s*[:–-]\s*(\d[\d\s,.']{0,9})\+?\b/gi, group: 1 },
];

/**
 * "501-1000 employees" style ranges, which LinkedIn-ish about pages print
 * verbatim.
 *
 * "People" is not in the noun list: avocor.com prints "Room sizes 1-2 People
 * 2-4 People 4-8 People", which the first version filed as a one-to-ten-person
 * company. A range of staff is written "employees" or "staff" on the pages
 * that mean it.
 */
const EMPLOYEE_RANGE_PATTERN =
  /\b(\d[\d\s,.']{0,9})\s*[–-]\s*(\d[\d\s,.']{0,9})\s*(?:\+\s*)?(?:employees|staff|team\s+members)\b/gi;

/**
 * A headcount this large is almost always something else — a customer count, a
 * student count, a download total — written next to the word "people". Above
 * the cap the sentence is dropped rather than believed.
 */
const MAX_BELIEVABLE_HEADCOUNT = 3_000_000;

/** The surrounding words, so a stored answer can be judged without the page. */
function quote(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + length + 40);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

export function foundedFromText(text: string): { founded: string; evidence: string } | null {
  let best: { year: number; strength: number; evidence: string } | null = null;
  let tiedAtBest = false;

  for (const { re, strength } of FOUNDED_PATTERNS) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) {
      const year = Number(match[1]);
      if (!plausibleYear(year)) continue;

      if (!best || strength > best.strength) {
        best = { year, strength, evidence: quote(text, match.index, match[0].length) };
        tiedAtBest = false;
      } else if (strength === best.strength && year !== best.year) {
        // Two equally strong sentences naming different years. The page is
        // ambiguous — a careers page citing a partner's founding, say — so
        // neither is reported. Keep scanning: a stronger rule can still win.
        tiedAtBest = true;
      }
    }
  }

  if (!best || tiedAtBest) return null;
  return { founded: String(best.year), evidence: best.evidence };
}

export function employeeRangeFromText(text: string): { employeeRange: string; evidence: string } | null {
  EMPLOYEE_RANGE_PATTERN.lastIndex = 0;
  let rangeMatch: RegExpExecArray | null;
  while ((rangeMatch = EMPLOYEE_RANGE_PATTERN.exec(text))) {
    const low = toCount(rangeMatch[1]);
    const high = toCount(rangeMatch[2]);
    // Read from the lower bound: a company publishing "501-1000" is claiming
    // at least 501, and the bucket that holds 501 is the one it belongs in.
    if (low >= 1 && high >= low && high <= MAX_BELIEVABLE_HEADCOUNT) {
      const bucket = employeeBucket(low);
      if (bucket) {
        return {
          employeeRange: bucket,
          evidence: quote(text, rangeMatch.index, rangeMatch[0].length),
        };
      }
    }
  }

  for (const { re, group } of EMPLOYEE_PATTERNS) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) {
      const count = toCount(match[group]);
      if (!Number.isFinite(count) || count < 1 || count > MAX_BELIEVABLE_HEADCOUNT) continue;
      const bucket = employeeBucket(count);
      if (!bucket) continue;
      return { employeeRange: bucket, evidence: quote(text, match.index, match[0].length) };
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Entry point                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Reads both fields out of one page.
 *
 * Structured markup wins over prose for each field independently: a site can
 * publish `foundingDate` and say nothing about headcount, and the sentence
 * rules still get their turn on the second field.
 */
export function extractFirmographics(html: string): FirmographicsResult {
  if (!html || !html.trim()) return { ...EMPTY };

  const structured = readJsonLd(html);
  const text = visibleText(html);

  const founded = structured.founded
    ? { value: structured.founded, evidence: structured.foundedEvidence, fromJsonLd: true }
    : (() => {
        const hit = foundedFromText(text);
        return hit ? { value: hit.founded, evidence: hit.evidence, fromJsonLd: false } : null;
      })();

  const employees = structured.employeeRange
    ? { value: structured.employeeRange, evidence: structured.employeeEvidence, fromJsonLd: true }
    : (() => {
        const hit = employeeRangeFromText(text);
        return hit ? { value: hit.employeeRange, evidence: hit.evidence, fromJsonLd: false } : null;
      })();

  if (!founded && !employees) return { ...EMPTY };

  return {
    founded: founded?.value ?? null,
    foundedEvidence: founded?.evidence ?? null,
    employeeRange: employees?.value ?? null,
    employeeEvidence: employees?.evidence ?? null,
    kind: founded?.fromJsonLd || employees?.fromJsonLd ? 'jsonld' : 'text',
  };
}

/**
 * Merges what several pages of one site said — typically the homepage and an
 * about page. The first page to answer a field wins, and callers are expected
 * to pass pages strongest-first (an about page before the homepage), because
 * "About us" prose states a founding year where a homepage hero rarely does.
 */
export function mergeFirmographics(results: FirmographicsResult[]): FirmographicsResult {
  const merged: FirmographicsResult = { ...EMPTY };
  for (const result of results) {
    if (!merged.founded && result.founded) {
      merged.founded = result.founded;
      merged.foundedEvidence = result.foundedEvidence;
    }
    if (!merged.employeeRange && result.employeeRange) {
      merged.employeeRange = result.employeeRange;
      merged.employeeEvidence = result.employeeEvidence;
    }
    if (result.kind === 'jsonld') merged.kind = 'jsonld';
    else if (result.kind === 'text' && !merged.kind) merged.kind = 'text';
  }
  if (!merged.founded && !merged.employeeRange) return { ...EMPTY };
  return merged;
}


/* -------------------------------------------------------------------------- */
/* Wikidata                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Second source, for the companies whose own sites publish neither field.
 *
 * Wikidata is public, structured and cited — inception (P571) and employee
 * count (P1128) are maintained claims, not an inference of ours — so a value
 * taken from it can be shown with the same honesty as one read off a company's
 * own page, as long as the row is really the right company. That last part is
 * the whole risk, and these rules exist to contain it: a search for "Acer"
 * returns the maple genus before the computer manufacturer.
 */

/** Properties a business carries. A taxon or a person has few of them. */
const COMPANY_CLAIM_PROPS = [
  'P856', // official website
  'P159', // headquarters location
  'P571', // inception
  'P452', // industry
  'P1128', // employees
  'P169', // chief executive officer
  'P1454', // legal form
  'P414', // stock exchange
  'P2139', // revenue
];

/** Taxon properties. Their presence settles it: this is a species, not a supplier. */
const TAXON_CLAIM_PROPS = ['P105', 'P225'];

export type WikidataCandidate = {
  id: string;
  label: string | null;
  aliases: string[];
  /** Hosts from P856, already reduced to bare hostnames. */
  sites: string[];
  /** The property ids this entity has claims for. */
  claimProps: string[];
};

/** Company suffixes a directory appends but an encyclopedia usually omits. */
const NAME_SUFFIXES =
  /\b(ltd|limited|llc|inc|incorporated|corp|corporation|plc|gmbh|bv|nv|ab|as|sa|srl|spa|pty|pte|co|company|group|holdings|international)\b/g;

export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(NAME_SUFFIXES, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

/** "acer.com" → "acer"; used only to compare one brand against another. */
function hostBrand(host: string): string {
  return host.split('.')[0]?.replace(/[^a-z0-9]/gi, '').toLowerCase() ?? '';
}

export function looksLikeCompany(candidate: WikidataCandidate): boolean {
  if (TAXON_CLAIM_PROPS.some((prop) => candidate.claimProps.includes(prop))) return false;
  return COMPANY_CLAIM_PROPS.filter((prop) => candidate.claimProps.includes(prop)).length >= 2;
}

/**
 * Whether a search result is the exhibitor, and on what grounds.
 *
 * "domain" — the entity's official website is the exhibitor's own site. Nothing
 * beats this; a registered domain belongs to one company.
 * "name" — the names match once suffixes are stripped, the entity reads as a
 * business, and its website corroborates the match: the two brands overlap,
 * as "acer.com" and "acer-group.com" do. An entity that publishes no website
 * at all is refused, because there is then nothing to check the name against —
 * that is how an unrelated "Airia" founded in 1968 was first attached to an AI
 * company founded decades later. Two companies sharing a trading name is the
 * case this would otherwise get wrong, and it is common.
 */
export function matchWikidataCandidate(
  candidate: WikidataCandidate,
  exhibitor: { name: string; host: string | null }
): 'domain' | 'name' | null {
  if (!looksLikeCompany(candidate)) return null;

  const host = exhibitor.host?.replace(/^www\./i, '').toLowerCase() ?? null;
  if (host && candidate.sites.includes(host)) return 'domain';

  const wanted = normalizeCompanyName(exhibitor.name);
  if (!wanted) return null;
  const names = [candidate.label, ...candidate.aliases].filter(Boolean) as string[];
  if (!names.some((name) => normalizeCompanyName(name) === wanted)) return null;

  // Corroboration is required, not merely "nothing contradicts it": the entity
  // must publish a website whose brand overlaps the exhibitor's.
  if (!host || candidate.sites.length === 0) return null;
  const brand = hostBrand(host);
  const related = candidate.sites.some((site) => {
    const other = hostBrand(site);
    return brand && other && (brand.includes(other) || other.includes(brand));
  });
  if (!related) return null;

  return 'name';
}

/**
 * The year from a Wikidata time value.
 *
 * Precision below 9 (year) means the claim itself is a decade or a century, so
 * it is refused rather than rounded into a founding year the source never
 * stated.
 */
export function wikidataYear(time: string | null | undefined, precision: number): string | null {
  if (!time) return null;
  if (!Number.isFinite(precision) || precision < 9) return null;
  const year = Number(time.match(/^[+-]?(\d{1,4})-/)?.[1]);
  return plausibleYear(year) ? String(year) : null;
}

/** P1128 amounts arrive as "+221000". */
export function wikidataEmployeeRange(amount: string | null | undefined): string | null {
  if (!amount) return null;
  const count = Number(String(amount).replace(/^\+/, ''));
  return employeeBucket(count);
}
