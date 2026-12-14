/**
 * Office locations (ExhibitorLocation) for a show's exhibitors, read from each
 * company's own website — the data behind the profile's Other Location tab.
 *
 * Scope is hard-limited to LOCATION_ENRICHMENT_EVENTS in
 * lib/exhibitors/locations.ts (BETT only). Any other --event is refused before
 * a single request is made; every other event's exhibitors show "Location
 * information pending import" in the UI.
 *
 * Per exhibitor: fetch the official homepage, follow its Contact / Locations /
 * About links (same site only; /contact as a fallback when none is linked),
 * honour robots.txt, and extract every printed office address — schema.org
 * PostalAddress markup first, then <address> elements and postcode blocks in
 * the text (footer included). Rules live in lib/exhibitors/locations.ts and are
 * tested offline. Nothing is invented: a field the page did not print stays
 * null and coordinates are kept only when the page published them.
 *
 * Reliability:
 *   - Resumable and idempotent. Every eligible exhibitor gets an
 *     ExhibitorLocationJob row (PENDING until finished); a run picks up PENDING
 *     rows only, so an interrupted run just continues. --retry-failed adds
 *     FAILED rows, --refetch re-reads everyone.
 *   - Controlled concurrency (--concurrency, default 4) and per-host throttling
 *     (one request per host every 1.5 s), 15 s timeouts, retries with
 *     exponential backoff on timeouts / 429 / 5xx.
 *   - Locations are upserted on (exhibitorId, dedupeKey); a stored location is
 *     never overwritten by a lower-confidence read of the same office, and
 *     offices not seen on a re-run are kept, not deleted.
 *   - A job is VERIFIED / PARTIALLY_VERIFIED / NEEDS_REVIEW only once a location
 *     was extracted AND saved; an HTTP 200 alone counts for nothing. A failed
 *     re-run never downgrades a job that already has saved locations.
 *
 * Usage:
 *   node --env-file=.env scripts/enrich-exhibitor-locations.mjs             # dry run: fetch + report, no writes
 *   node --env-file=.env scripts/enrich-exhibitor-locations.mjs --apply     # write to the DB (resumes)
 *   node --env-file=.env scripts/enrich-exhibitor-locations.mjs --apply --retry-failed
 *   node --env-file=.env scripts/enrich-exhibitor-locations.mjs --apply --refetch
 *   node --env-file=.env scripts/enrich-exhibitor-locations.mjs --apply --refetch --prune
 *     (--prune: after a successful read, remove stored offices the read no longer
 *      finds — never admin-reviewed rows, never when the site could not be read)
 *   node --env-file=.env scripts/enrich-exhibitor-locations.mjs --status    # progress counts only, no network
 *   options: --limit N  --concurrency N  --only <exhibitorId>
 *
 * Report: reports/exhibitor-locations/<slug>.{md,csv}
 */
import { PrismaClient } from '@prisma/client';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

register(
  'data:text/javascript,' +
    encodeURIComponent(`
  export async function load(url, context, next) {
    if (url.endsWith('.ts')) {
      const r = await next(url, { ...context, format: 'module' });
      const { transformSync } = await import(${JSON.stringify(
        'file://' + join(ROOT, 'node_modules/esbuild/lib/main.js').replace(/\\/g, '/')
      )});
      return { ...r, source: transformSync(r.source.toString(), { loader: 'ts', format: 'esm' }).code };
    }
    return next(url, context);
  }
`),
  import.meta.url
);

const L = await import('file://' + join(ROOT, 'lib/exhibitors/locations.ts').replace(/\\/g, '/'));
const CH = await import('file://' + join(ROOT, 'lib/exhibitors/companies-house.ts').replace(/\\/g, '/'));

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const APPLY = args.includes('--apply');
const STATUS_ONLY = args.includes('--status');
const RETRY_FAILED = args.includes('--retry-failed');
const REFETCH = args.includes('--refetch');
const PRUNE = args.includes('--prune');
const DEEP = args.includes('--deep');
// Re-read (with --prune) the exhibitors the deep pass itself enriched, after a rules change.
const REDO_DEEP = args.includes('--redo-deep');
const EVENT_SLUG = flag('--event', L.LOCATION_ENRICHMENT_EVENTS[0]);
const LIMIT = Number(flag('--limit', 0)) || 0;
const CONCURRENCY = Math.max(1, Math.min(8, Number(flag('--concurrency', 4)) || 4));
const ONLY = flag('--only', null);

if (!L.isLocationEnrichmentEvent(EVENT_SLUG)) {
  console.error(
    `Refusing: "${EVENT_SLUG}" is not in LOCATION_ENRICHMENT_EVENTS (${L.LOCATION_ENRICHMENT_EVENTS.join(', ')}). ` +
      'Other events stay "pending import" by design.'
  );
  process.exit(2);
}

const UA = process.env.FETCH_USER_AGENT ?? 'Mozilla/5.0 (compatible; PrismconnexCRM/1.0; office-location enrichment)';
const TIMEOUT_MS = 15_000;
const HOST_GAP_MS = 1_500;
const MAX_PAGES = 4;
const MAX_LOCATIONS = 15;

const prisma = new PrismaClient();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ----------------------------- progress only ------------------------------ */

async function progress() {
  const eligible = await prisma.eventExhibitor.count({ where: { eventSlug: EVENT_SLUG } });
  const groups = await prisma.exhibitorLocationJob.groupBy({ by: ['status'], where: { eventSlug: EVENT_SLUG }, _count: true });
  const counts = Object.fromEntries(L.JOB_STATUSES.map((s) => [s, 0]));
  for (const g of groups) counts[g.status] = g._count;
  const tracked = Object.values(counts).reduce((a, b) => a + b, 0);
  counts.PENDING += eligible - tracked; // exhibitors with no job row yet are awaiting processing
  const locations = await prisma.exhibitorLocation.count({ where: { eventSlug: EVENT_SLUG } });
  return { eligible, counts, locations, reconciles: Object.values(counts).reduce((a, b) => a + b, 0) === eligible };
}

if (STATUS_ONLY) {
  console.log(JSON.stringify({ event: EVENT_SLUG, ...(await progress()) }, null, 2));
  await prisma.$disconnect();
  process.exit(0);
}

/* -------------------------------- fetching -------------------------------- */

const lastHit = new Map();
function hostOf(url) {
  try { return new URL(url).hostname; } catch { return null; }
}

async function throttle(host) {
  // Reserve the slot before waiting, so concurrent workers queue behind each other.
  const now = Date.now();
  const next = Math.max(now, (lastHit.get(host) ?? 0) + HOST_GAP_MS);
  lastHit.set(host, next);
  if (next > now) await sleep(next - now);
}

async function fetchOnce(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'en' },
    });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok) return { ok: false, status: res.status, url: res.url || url, text: '' };
    if (type && !/html|xml|text\/plain/i.test(type)) return { ok: false, status: 415, url: res.url || url, text: '' };
    return { ok: true, status: res.status, url: res.url || url, text: (await res.text()).slice(0, 2_000_000) };
  } catch (error) {
    return { ok: false, status: 0, url, text: '', error: error?.name === 'AbortError' ? 'timeout' : error?.cause?.code ?? error?.message ?? 'error' };
  } finally {
    clearTimeout(timer);
  }
}

/** Retries timeouts, 429 and 5xx with exponential backoff (2 s, 4 s). */
async function fetchPage(url) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return { ok: false, status: 0, url, text: '', error: 'bad url' };
  }
  let res;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await throttle(host);
    res = await fetchOnce(url);
    const transient = res.status === 0 || res.status === 429 || res.status >= 500;
    if (res.ok || !transient) break;
    await sleep(2_000 * 2 ** attempt);
  }
  return res;
}

const robotsCache = new Map();
async function robotsRules(origin) {
  if (!robotsCache.has(origin)) {
    robotsCache.set(
      origin,
      (async () => {
        const res = await fetchPage(`${origin}/robots.txt`);
        return res.ok ? L.parseRobots(res.text) : [];
      })()
    );
  }
  return robotsCache.get(origin);
}

function normalizeWebsite(raw) {
  if (!raw) return null;
  const text = raw.trim();
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).toString();
  } catch {
    return null;
  }
}

const SOURCE_NAME = {
  contact: 'Official Contact Us page',
  locations: 'Official locations page',
  about: 'Official About page',
  legal: 'Official legal / imprint page',
  home: 'Official website footer',
  other: 'Official website',
};
const KIND_RANK = { contact: 4, locations: 4, legal: 3, about: 2, home: 1, other: 1 };

/* ------------------------------ one exhibitor ----------------------------- */

async function processExhibitor(row) {
  const website = normalizeWebsite(row.websiteUrl);
  if (!website) return { status: 'NOT_FOUND', error: 'No official website on record', pages: [], locations: [] };

  const home = await fetchPage(website);
  if (!home.ok) {
    return { status: 'FAILED', error: `Homepage unavailable (${home.status || home.error})`, pages: [website], locations: [] };
  }
  const homeUrl = home.url;
  const origin = new URL(homeUrl).origin;
  const rules = await robotsRules(origin);

  let candidates = L.findCandidatePages(home.text, homeUrl, MAX_PAGES);
  if (!candidates.length) candidates = L.FALLBACK_CONTACT_PATHS.map((path) => new URL(path, origin).toString());

  const pages = [{ url: homeUrl, kind: 'home', text: home.text }];
  const skipped = [];
  for (const url of candidates) {
    if (pages.length > MAX_PAGES) break;
    const path = new URL(url).pathname;
    if (!L.robotsAllows(rules, path)) {
      skipped.push(`${url} (robots.txt)`);
      continue;
    }
    const res = await fetchPage(url);
    if (!res.ok) continue;
    if (pages.some((page) => page.url === res.url)) continue;
    pages.push({ url: res.url, kind: L.pageKindOf(res.url, homeUrl), text: res.text });
    // Fallback paths: stop at the first that exists.
    if (!L.findCandidatePages(home.text, homeUrl, 1).length) break;
  }

  const found = [];
  for (const page of pages) {
    for (const loc of [...L.extractJsonLdLocations(page.text), ...L.extractTextLocations(page.text)]) {
      if (L.isThirdPartyAddress(loc, row.companyName, hostOf(row.websiteUrl))) continue;
      found.push({ ...loc, sourceUrl: page.url, pageKind: page.kind });
    }
  }
  // Same office on several pages: keep the strongest page as its source.
  found.sort((a, b) => KIND_RANK[b.pageKind] - KIND_RANK[a.pageKind]);
  const unique = L.dedupeLocations(found)
    .map((loc) => ({ ...loc, scored: L.scoreLocation(loc, loc.pageKind) }))
    .sort((a, b) => b.scored.score - a.scored.score)
    .slice(0, MAX_LOCATIONS);

  const contactPage = pages.find((page) => page.kind === 'contact')?.url ?? null;
  return {
    status: unique.length ? L.jobStatusFor(unique.map((loc) => loc.scored.status)) : 'NOT_FOUND',
    error: unique.length ? null : `No printed office address on ${pages.length} official page(s)${skipped.length ? `; skipped ${skipped.join(', ')}` : ''}`,
    pages: pages.map((page) => page.url),
    contactPage,
    website: homeUrl,
    locations: unique,
  };
}

async function companyIdFor(websiteUrl) {
  const host = (() => {
    try {
      return new URL(normalizeWebsite(websiteUrl)).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return null;
    }
  })();
  if (!host) return null;
  const rows = await prisma.$queryRawUnsafe('SELECT id FROM "DiscoveryCompany" WHERE lower(domain) = $1 LIMIT 1', host);
  return rows[0]?.id ?? null;
}

async function save(row, result, fetchedAt) {
  const companyId = result.locations.length ? await companyIdFor(row.websiteUrl) : null;
  for (const loc of result.locations) {
    const dedupeKey = L.locationDedupeKey(loc);
    const existing = await prisma.exhibitorLocation.findUnique({ where: { exhibitorId_dedupeKey: { exhibitorId: row.id, dedupeKey } } });
    // Update policy (LOCATION_RULES_VERSION in lib/exhibitors/locations.ts):
    // an admin-reviewed row is never replaced; under the same rules version a
    // weaker read never replaces a stronger one; a row written by older rules
    // is replaced by a read under the current rules.
    if (existing) {
      const reviewed = existing.evidence.some((line) => line.startsWith('review '));
      const sameRules = existing.evidence.includes(`rules: v${L.LOCATION_RULES_VERSION}`);
      if (reviewed || (sameRules && existing.confidenceScore > loc.scored.score)) continue;
    }
    const data = {
      eventSlug: row.eventSlug,
      companyId,
      officeName: loc.officeName,
      officeType: loc.officeType,
      region: loc.region,
      state: loc.state,
      city: loc.city,
      country: loc.country,
      streetAddress: loc.streetAddress,
      addressLine2: loc.addressLine2,
      postalCode: loc.postalCode,
      latitude: loc.latitude,
      longitude: loc.longitude,
      sourceName: loc.sourceName ?? SOURCE_NAME[loc.pageKind] ?? 'Official website',
      sourceUrl: loc.sourceUrl,
      officialWebsite: result.website,
      fetchedAt,
      verificationStatus: loc.forceStatus ?? loc.scored.status,
      confidenceScore: loc.scored.score,
      evidence: [
        `printed: ${loc.rawText.slice(0, 400)}`,
        `read from: ${loc.method === 'registry' ? 'Companies House register (registered office)' : loc.method === 'jsonld' ? 'schema.org PostalAddress markup' : loc.method === 'address-tag' ? '<address> element' : 'page text'}`,
        ...(loc.extraEvidence ?? []),
        ...(loc.countryFromPostcode ? ['country: from the postcode format (the page did not print it)'] : []),
        ...loc.scored.factors.map((f) => `confidence ${f}`),
        `rules: v${L.LOCATION_RULES_VERSION}`,
      ],
    };
    await prisma.exhibitorLocation.upsert({
      where: { exhibitorId_dedupeKey: { exhibitorId: row.id, dedupeKey } },
      create: { exhibitorId: row.id, dedupeKey, ...data },
      update: data,
    });
  }

  // --prune: after a successful read of the site, drop stored offices this read
  // no longer finds (e.g. a false positive the rules now reject). Only when the
  // site was actually read, and never a row an admin has reviewed.
  if (PRUNE && result.status !== 'FAILED') {
    const keep = result.locations.map((loc) => L.locationDedupeKey(loc));
    const stale = await prisma.exhibitorLocation.findMany({
      where: keep.length ? { exhibitorId: row.id, dedupeKey: { notIn: keep } } : { exhibitorId: row.id },
      select: { id: true, evidence: true },
    });
    const removable = stale.filter((loc) => !loc.evidence.some((line) => line.startsWith('review ')));
    if (removable.length) await prisma.exhibitorLocation.deleteMany({ where: { id: { in: removable.map((loc) => loc.id) } } });
  }

  // Status is decided from everything saved for the exhibitor, so a failed
  // re-run never downgrades one that already has locations.
  const saved = await prisma.exhibitorLocation.findMany({ where: { exhibitorId: row.id }, select: { verificationStatus: true } });
  const status = saved.length ? L.jobStatusFor(saved.map((s) => s.verificationStatus)) : result.status;
  await prisma.exhibitorLocationJob.update({
    where: { exhibitorId: row.id },
    data: {
      status,
      lastError: result.error,
      pagesChecked: result.pages,
      contactPageUrl: result.contactPage ?? null,
      locationsFound: saved.length,
      finishedAt: new Date(),
    },
  });
  return { status, saved: saved.length };
}

/* ------------------------------- deep pass -------------------------------- */
/*
 * --deep: only exhibitors with no saved location. One good address is enough
 * (a head office, registered office or main business address), so it stops at
 * the first verified one. Order:
 *   1. the official site, wider: contact/locations/legal/imprint/privacy/terms
 *      links, the sitemap, and common paths;
 *   2. when the site itself cannot be read, search-engine discovery restricted
 *      to the official domain (site:host), fetching only official-domain hits;
 *   3. UK companies: the Companies House registered office, matched by a
 *      registration number printed on the official site or found earlier by
 *      the headcount run; a name-only match is saved as NEEDS_REVIEW.
 */

const CH_BASE = 'https://find-and-update.company-information.service.gov.uk';
const DEEP_MAX_PAGES = 10;
let lastCh = 0;
async function chGet(path) {
  const wait = lastCh + 600 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCh = Date.now();
  let res = await fetchOnce(CH_BASE + path);
  for (let attempt = 1; attempt <= 3 && !res.ok && res.status !== 404; attempt += 1) {
    await sleep(res.status === 429 ? 30_000 : 3_000 * attempt);
    lastCh = Date.now();
    res = await fetchOnce(CH_BASE + path);
  }
  return res;
}

let searchBlocked = false;
let lastSearch = 0;
/** DuckDuckGo HTML results restricted to the official host; only that host's URLs are returned. */
async function searchOfficialPages(host, companyName) {
  if (searchBlocked) return [];
  const wait = lastSearch + 4_000 - Date.now();
  if (wait > 0) await sleep(wait);
  lastSearch = Date.now();
  const query = `site:${host} contact OR address OR impressum OR "registered office"`;
  const res = await fetchOnce(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
  if (!res.ok || /anomaly|captcha|unusual traffic/i.test(res.text)) {
    // Respect the block: stop searching for the rest of the run.
    searchBlocked = true;
    console.log(`  search unavailable (${res.status}); continuing without search-engine discovery`);
    return [];
  }
  const urls = [];
  for (const m of Array.from(res.text.matchAll(/href="[^"]*?uddg=([^&"]+)/g))) {
    try {
      const url = new URL(decodeURIComponent(m[1]));
      if (url.hostname.replace(/^www\./, '') === host && !urls.includes(url.toString())) urls.push(url.toString());
    } catch {}
  }
  return urls.slice(0, 4);
}

function isUkCandidate(row, host) {
  return /united kingdom|^uk$|england|scotland|wales/i.test(row.country ?? '') || /\.uk$/.test(host ?? '') || (!row.country && !!host);
}

/** Registered office from Companies House for a company number, checked against the exhibitor. */
async function registryLocation(number, row, host, how) {
  const res = await chGet(`/company/${number}`);
  if (!res.ok) return { error: `Companies House ${number} unavailable (${res.status || res.error})` };
  const profile = CH.parseCompanyProfile(res.text);
  if (profile.status && /dissolved|liquidation|removed/i.test(profile.status)) return { error: `Companies House ${number} is ${profile.status}` };
  if (profile.name && !CH.registerNameFits(profile.name, row.companyName, host)) {
    return { error: `Companies House ${number} (${profile.name}) does not fit ${row.companyName}` };
  }
  const line = CH.parseRegisteredOffice(res.text);
  const loc = line ? L.locationFromRegisterAddress(line) : null;
  if (!loc) return { error: `Companies House ${number}: no parseable registered office` };
  return {
    loc: {
      ...loc,
      pageKind: 'other',
      sourceUrl: `${CH_BASE}/company/${number}`,
      sourceName: 'Companies House register (registered office)',
      forceStatus: how === 'name' ? 'NEEDS_REVIEW' : undefined,
      extraEvidence: [
        `register: company ${number}${profile.name ? ` (${profile.name})` : ''}`,
        `matched by: ${how === 'printed' ? 'registration number printed on the official website' : how === 'headcount' ? 'register match from the headcount enrichment' : 'exact registered-name match only — verify manually'}`,
      ],
    },
  };
}

async function processExhibitorDeep(row) {
  const website = normalizeWebsite(row.websiteUrl);
  const notes = [];
  const pages = [];
  let host = null;
  let siteReadable = false;

  if (website) {
    host = new URL(website).hostname.replace(/^www\./, '');
    const home = await fetchPage(website);
    const origin = home.ok ? new URL(home.url).origin : new URL(website).origin;
    const rules = await robotsRules(origin);
    if (home.ok) {
      siteReadable = true;
      pages.push({ url: home.url, kind: 'home', text: home.text });
    } else {
      notes.push(`homepage unavailable (${home.status || home.error})`);
    }
    // Host does not answer at all (DNS, refused, timeout): no point asking for more pages.
    const hostDown = !home.ok && home.status === 0;

    // Candidate official pages: homepage links, sitemap, common paths.
    const candidates = [];
    if (home.ok) candidates.push(...L.findCandidatePages(home.text, home.url, 8));
    const robotsText = hostDown ? { ok: false } : await fetchPage(`${origin}/robots.txt`);
    const sitemapUrls = robotsText.ok ? L.sitemapsFromRobots(robotsText.text) : [];
    if (!sitemapUrls.length && !hostDown) sitemapUrls.push(`${origin}/sitemap.xml`);
    for (const sm of sitemapUrls.slice(0, 2)) {
      const res = await fetchPage(sm);
      if (!res.ok) continue;
      candidates.push(...L.pagesFromSitemap(res.text, origin));
      // A sitemap index: look into its page sitemaps.
      const children = Array.from(res.text.matchAll(/<sitemap>\s*<loc>\s*([^<\s]+)/gi)).map((m) => m[1]).filter((u) => /page|post_type|pages|main|sitemap-0|en/i.test(u)).slice(0, 2);
      for (const child of children) {
        const c = await fetchPage(child);
        if (c.ok) candidates.push(...L.pagesFromSitemap(c.text, origin));
      }
    }
    // A blocked homepage (403 etc.) usually means the whole site is: try only the two likeliest pages.
    if (!hostDown) candidates.push(...L.DEEP_FALLBACK_PATHS.slice(0, home.ok ? undefined : 2).map((path) => new URL(path, origin).toString()));
    if (!home.ok) {
      const found = await searchOfficialPages(host, row.companyName);
      if (found.length) notes.push(`search-engine discovery: ${found.length} official page(s)`);
      candidates.unshift(...found);
    }

    const tried = new Set(pages.map((page) => page.url));
    let fetched = 0;
    let blockedInARow = 0;
    for (const url of candidates) {
      if (fetched >= DEEP_MAX_PAGES || blockedInARow >= 3) break;
      if (tried.has(url)) continue;
      tried.add(url);
      let path;
      try {
        path = new URL(url).pathname;
      } catch {
        continue;
      }
      if (!L.robotsAllows(rules, path)) {
        notes.push(`skipped ${url} (robots.txt)`);
        continue;
      }
      fetched += 1;
      const res = await (home.ok ? fetchPage(url) : fetchOnce(url));
      if (!res.ok) {
        if (res.status === 0 || res.status === 403 || res.status === 429) blockedInARow += 1;
        continue;
      }
      blockedInARow = 0;
      if (pages.some((page) => page.url === res.url)) continue;
      siteReadable = true;
      const page = { url: res.url, kind: L.pageKindOf(res.url, website), text: res.text };
      pages.push(page);
      // One verified address is enough.
      const quick = [...L.extractJsonLdLocations(page.text), ...L.extractTextLocations(page.text)].map((loc) => L.scoreLocation(loc, page.kind));
      if (quick.some((sc) => sc.status === 'VERIFIED')) break;
    }
  } else {
    notes.push('no official website on record');
  }

  const found = [];
  for (const page of pages) {
    for (const loc of [...L.extractJsonLdLocations(page.text), ...L.extractTextLocations(page.text)]) {
      if (L.isThirdPartyAddress(loc, row.companyName, hostOf(row.websiteUrl))) continue;
      found.push({ ...loc, sourceUrl: page.url, pageKind: page.kind });
    }
  }
  found.sort((a, b) => KIND_RANK[b.pageKind] - KIND_RANK[a.pageKind]);
  let unique = L.dedupeLocations(found)
    .map((loc) => ({ ...loc, scored: L.scoreLocation(loc, loc.pageKind) }))
    .sort((a, b) => b.scored.score - a.scored.score)
    .slice(0, 5);

  // Companies House fallback when the site gave no verified address.
  if (!unique.some((loc) => loc.scored.status === 'VERIFIED') && isUkCandidate(row, host)) {
    const numbers = new Map();
    const fromHeadcount = row.firmographicsSource?.match(/companies-house:([0-9A-Z]{8})/i)?.[1];
    if (fromHeadcount) numbers.set(fromHeadcount.toUpperCase(), 'headcount');
    for (const page of pages) for (const n of CH.extractCompanyNumbers(page.text)) if (!numbers.has(n)) numbers.set(n, 'printed');
    if (!numbers.size && CH.hasLegalSuffix(row.companyName)) {
      const search = await chGet(`/search/companies?q=${encodeURIComponent(row.companyName)}`);
      if (search.ok) {
        const exact = CH.parseSearchResults(search.text).filter((hit) => hit.active && CH.sameCompanyName(hit.name, row.companyName));
        if (exact.length === 1) numbers.set(exact[0].number, 'name');
        else notes.push(`register name search: ${exact.length} exact active matches`);
      }
    }
    for (const [number, how] of Array.from(numbers.entries()).slice(0, 3)) {
      const r = await registryLocation(number, row, host, how);
      if (r.loc) {
        unique = [...unique, { ...r.loc, scored: L.scoreLocation(r.loc, 'other') }];
        pages.push({ url: r.loc.sourceUrl, kind: 'other', text: '' });
        break;
      }
      notes.push(r.error);
    }
  }

  return {
    status: unique.length ? L.jobStatusFor(unique.map((loc) => loc.forceStatus ?? loc.scored.status)) : siteReadable || !website ? 'NOT_FOUND' : 'FAILED',
    error: `[deep] ${unique.length ? 'address found' : 'no address found'} on ${pages.length} page(s)${notes.length ? '; ' + notes.join('; ') : ''}`.slice(0, 900),
    pages: pages.map((page) => page.url),
    contactPage: pages.find((page) => page.kind === 'contact')?.url ?? null,
    website: website ? pages.find((page) => page.kind === 'home')?.url ?? website : null,
    locations: unique,
  };
}

/* ---------------------------------- main ---------------------------------- */

const exhibitors = await prisma.eventExhibitor.findMany({
  where: { eventSlug: EVENT_SLUG, ...(ONLY ? { id: ONLY } : {}) },
  select: { id: true, eventSlug: true, companyName: true, websiteUrl: true, country: true, firmographicsSource: true },
  orderBy: { companyName: 'asc' },
});

if (APPLY) {
  // Every eligible exhibitor gets a job row, so the counts always reconcile.
  await prisma.exhibitorLocationJob.createMany({
    data: exhibitors.map((row) => ({ exhibitorId: row.id, eventSlug: row.eventSlug })),
    skipDuplicates: true,
  });
}

const jobs = await prisma.exhibitorLocationJob.findMany({
  where: { eventSlug: EVENT_SLUG },
  select: { exhibitorId: true, status: true, lastError: true, locationsFound: true },
});
const jobStatus = new Map(jobs.map((job) => [job.exhibitorId, job.status]));
const jobById = new Map(jobs.map((job) => [job.exhibitorId, job]));
const withLocations = new Set(
  (await prisma.exhibitorLocation.groupBy({ by: ['exhibitorId'], where: { eventSlug: EVENT_SLUG } })).map((g) => g.exhibitorId)
);
let queue = exhibitors.filter((row) => {
  if (DEEP) {
    // Never touch an exhibitor that already has a location; resume past ones the deep pass finished.
    const job = jobById.get(row.id);
    if (REDO_DEEP) return withLocations.has(row.id) && !!job?.lastError?.startsWith('[deep]');
    if (withLocations.has(row.id)) return false;
    if (ONLY) return true;
    const deepDone = job?.lastError?.startsWith('[deep]');
    return !deepDone || (RETRY_FAILED && job?.status === 'FAILED');
  }
  if (ONLY || REFETCH) return true;
  const status = jobStatus.get(row.id) ?? 'PENDING';
  return status === 'PENDING' || (RETRY_FAILED && status === 'FAILED');
});
if (LIMIT) queue = queue.slice(0, LIMIT);

console.log(
  `${EVENT_SLUG}: ${exhibitors.length} eligible exhibitors, ${queue.length} to process ` +
    `(${APPLY ? 'APPLY' : 'dry run'}, concurrency ${CONCURRENCY})`
);

const report = [];
let done = 0;
let stopping = false;
process.on('SIGINT', () => {
  // Rows still in flight stay PENDING, so the next run picks them up.
  stopping = true;
  console.log('\nStopping after in-flight exhibitors finish…');
});

async function worker() {
  while (queue.length && !stopping) {
    const row = queue.shift();
    const fetchedAt = new Date();
    if (APPLY) {
      await prisma.exhibitorLocationJob.update({
        where: { exhibitorId: row.id },
        data: { attempts: { increment: 1 }, startedAt: fetchedAt },
      });
    }
    let result;
    try {
      result = DEEP ? await processExhibitorDeep(row) : await processExhibitor(row);
    } catch (error) {
      result = { status: 'FAILED', error: `Unexpected: ${error?.message ?? error}`, pages: [], locations: [] };
    }
    let final = { status: result.status, saved: result.locations.length };
    if (APPLY) {
      try {
        final = await save(row, result, fetchedAt);
      } catch (error) {
        // Left PENDING with the error recorded, so a re-run retries it.
        await prisma.exhibitorLocationJob
          .update({ where: { exhibitorId: row.id }, data: { lastError: `Save failed: ${error?.message ?? error}`.slice(0, 500) } })
          .catch(() => {});
        final = { status: 'PENDING', saved: 0 };
      }
    }
    done += 1;
    report.push({ row, result, final });
    console.log(
      `[${done}] ${final.status.padEnd(18)} ${String(final.saved).padStart(2)} loc  ${row.companyName}` +
        (result.error && !result.locations.length ? `  — ${result.error}` : '')
    );
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));

/* --------------------------------- report --------------------------------- */

const outDir = join(ROOT, 'reports', 'exhibitor-locations');
mkdirSync(outDir, { recursive: true });
const csvCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
const header = ['exhibitor', 'status', 'office_type', 'office_name', 'street', 'city', 'state', 'postal_code', 'country', 'confidence', 'location_status', 'source_url', 'note'];

if (!APPLY) {
  // Dry run: nothing was saved, so report what this run found.
  const csv = [
    header.join(','),
    ...report.flatMap(({ row, result }) =>
      result.locations.length
        ? result.locations.map((loc) =>
            [row.companyName, result.status, loc.officeType, loc.officeName, loc.streetAddress, loc.city, loc.state, loc.postalCode, loc.country, loc.scored.score, loc.scored.status, loc.sourceUrl, 'dry run'].map(csvCell).join(',')
          )
        : [[row.companyName, result.status, '', '', '', '', '', '', '', '', '', result.pages[0] ?? '', result.error].map(csvCell).join(',')]
    ),
  ].join('\n');
  writeFileSync(join(outDir, `${EVENT_SLUG}-dry-run.csv`), csv);
  console.log(`Dry run done: ${report.length} processed, ${report.reduce((n, r) => n + r.result.locations.length, 0)} locations found.`);
} else {
  // Applied: the report is the whole event as stored, whatever this run covered.
  const all = await prisma.eventExhibitor.findMany({
    where: { eventSlug: EVENT_SLUG },
    select: { companyName: true, locationJob: true, locations: true },
    orderBy: { companyName: 'asc' },
  });
  const csv = [
    header.join(','),
    ...all.flatMap(({ companyName, locationJob, locations }) => {
      const status = locationJob?.status ?? 'PENDING';
      return locations.length
        ? locations.map((loc) =>
            [companyName, status, loc.officeType, loc.officeName, loc.streetAddress, loc.city, loc.state, loc.postalCode, loc.country, loc.confidenceScore, loc.verificationStatus, loc.sourceUrl, ''].map(csvCell).join(',')
          )
        : [[companyName, status, '', '', '', '', '', '', '', '', '', locationJob?.pagesChecked?.[0] ?? '', locationJob?.lastError ?? ''].map(csvCell).join(',')];
    }),
  ].join('\n');
  writeFileSync(join(outDir, `${EVENT_SLUG}.csv`), csv);

  const summary = await progress();
  const md = [
    `# Exhibitor office locations — ${EVENT_SLUG}`,
    '',
    `Updated: ${new Date().toISOString()} · processed in the last run: ${report.length}`,
    '',
    `Eligible exhibitors: ${summary.eligible}`,
    '',
    '| Status | Exhibitors |',
    '|---|---|',
    ...Object.entries(summary.counts).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    `Office location records saved: ${summary.locations}`,
    `Counts reconcile with eligible total: ${summary.reconciles ? 'yes' : 'NO'}`,
    '',
    'Per-row detail: the CSV beside this file.',
  ].join('\n');
  writeFileSync(join(outDir, `${EVENT_SLUG}.md`), md + '\n');
  console.log(JSON.stringify(summary, null, 2));
}
await prisma.$disconnect();
