/**
 * Organizer Details for every Find Shows event: research each catalog organizer on its own official website
 * and stage registry entries for data/find-shows-organizers.json (read by lib/find-shows/organizers.ts).
 *
 * Nothing here touches a database, and nothing goes live until `--apply`: research output is written to
 * reports/organizer-enrichment/ only. Rules are pure and tested in lib/find-shows/organizer-enrichment.ts.
 *
 * Per organizer (catalog name, trimmed):
 *   1. Candidate sites: the non-free email domains and website domains of its events, plus sites the events'
 *      own homepages link as "Organised by". Shared hosts (facebook, eventbrite …) never count.
 *   2. A candidate is the organizer's site only if the site names itself the organizer (schema.org
 *      Organization, og:site_name, copyright line, title, or a domain that spells the name).
 *   3. From that site's home + contact/about/imprint pages: official name, logo (downloaded, SVG must be
 *      inert), office address (printed, never inferred; third-party addresses dropped), phone, role-mailbox
 *      email on the organizer's own domain, and the LinkedIn company page the site itself links to —
 *      linkedin.com is never requested.
 *   4. An event gets these details only when an official site ties it to the organizer: same domain, the
 *      organizer's site links the show, or the show's site links/credits the organizer. The catalog naming
 *      the organizer is not enough on its own (it credits organizers with shows they no longer run).
 *
 * Politeness: robots.txt honoured, one request per host every 1.5 s, 15 s timeouts, one retry with backoff,
 * an identifying User-Agent. Free public sources only; no search engines, no paid APIs.
 *
 * Resumable: every finished organizer is appended to state.jsonl after each batch (default 25); a run skips
 * organizers already there. Event homepages read for step 4 are cached in event-sites.jsonl.
 *
 * Usage:
 *   node scripts/organizers/enrich.mjs                 # research (resumes), then write the report
 *   node scripts/organizers/enrich.mjs --report        # rebuild the report from state only, no network
 *   node scripts/organizers/enrich.mjs --status        # progress counts only
 *   node scripts/organizers/enrich.mjs --retry-failed  # re-research organizers whose sites could not be read
 *   node scripts/organizers/enrich.mjs --redo-redirected  # re-research entries whose site redirected to another domain
 *   node scripts/organizers/enrich.mjs --apply         # AFTER REVIEW: merge into the registry + copy logos
 *   options: --offset N (skip N pending, for sampling)  --batch-size N  --concurrency N  --limit N (organizers this run)  --only "<catalog name>"
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, importTs } from './ts-loader.mjs';

const R = await importTs('lib/find-shows/organizer-enrichment.ts');
const L = await importTs('lib/exhibitors/locations.ts');
const { findShowEvents } = await importTs('lib/find-shows/catalog.ts');
const { COUNTRIES_BY_ISO } = await importTs('lib/find-shows/country-resolution.ts');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const STATUS_ONLY = args.includes('--status');
const REPORT_ONLY = args.includes('--report');
const APPLY = args.includes('--apply');
const RETRY_FAILED = args.includes('--retry-failed');
const REDO_REDIRECTED = args.includes('--redo-redirected');
const REDO_NAMES = flag('--redo-names', null) ? new Set(readFileSync(flag('--redo-names', null), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)) : null;
const BATCH_SIZE = Math.max(1, Number(flag('--batch-size', 25)) || 25);
const CONCURRENCY = Math.max(1, Math.min(10, Number(flag('--concurrency', 6)) || 6));
const LIMIT = Number(flag('--limit', 0)) || 0;
const OFFSET = Number(flag('--offset', 0)) || 0;
const ONLY = flag('--only', null);

const OUT = process.env.ORGANIZER_OUT ?? join(ROOT, 'reports', 'organizer-enrichment');
const LOGO_DIR = join(OUT, 'logos');
const STATE = join(OUT, 'state.jsonl');
const SITES = join(OUT, 'event-sites.jsonl');
const REGISTRY = join(ROOT, 'data', 'find-shows-organizers.json');
const PUBLIC_LOGOS = join(ROOT, 'public', 'images', 'find-shows', 'organizers');
mkdirSync(LOGO_DIR, { recursive: true });

const UA = process.env.FETCH_USER_AGENT ?? 'Mozilla/5.0 (compatible; PrismconnexCRM/1.0; organizer-details research; respects robots.txt)';
const TIMEOUT_MS = 15_000;
const HOST_GAP_MS = 1_500;
const MAX_HTML = 1_500_000;
const MAX_CANDIDATES = 5;
const MAX_SUBPAGES = 4;
const TODAY = new Date().toISOString().slice(0, 10);

/* --------------------------------- catalog -------------------------------- */

const groups = new Map();
for (const event of findShowEvents) {
  const name = (event.organizer ?? '').trim();
  if (!name) continue;
  const group = groups.get(name) ?? { name, events: [] };
  group.events.push(event);
  groups.set(name, group);
}
const organizers = [...groups.values()].sort((a, b) => b.events.length - a.events.length || a.name.localeCompare(b.name));

const readJsonl = (file) =>
  existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } })
    : [];

const state = new Map();
for (const record of readJsonl(STATE)) state.set(record.catalogName, record); // last write wins
const siteCache = new Map();
for (const record of readJsonl(SITES)) siteCache.set(record.host, record);

/* -------------------------------- fetching -------------------------------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lastHit = new Map();
async function throttle(host) {
  const now = Date.now();
  const next = Math.max(now, (lastHit.get(host) ?? 0) + HOST_GAP_MS);
  lastHit.set(host, next);
  if (next > now) await sleep(next - now);
}

let requests = 0;
const MAX_IN_FLIGHT = 12;
let inFlight = 0;
const waiting = [];
async function slot() {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise((resolve) => waiting.push(resolve));
  inFlight += 1;
}
function release() {
  inFlight -= 1;
  waiting.shift()?.();
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
const robotsCache = new Map();
async function robotsFor(origin) {
  if (!robotsCache.has(origin)) {
    robotsCache.set(
      origin,
      (async () => {
        try {
          const response = await rawFetch(`${origin}/robots.txt`, 'text');
          return response.ok ? L.parseRobots(response.text) : [];
        } catch {
          return [];
        }
      })()
    );
  }
  return robotsCache.get(origin);
}

async function rawFetch(url, as) {
  const host = new URL(url).hostname;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await throttle(host);
    requests += 1;
    await slot();
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: as === 'bytes' ? 'image/*,*/*;q=0.5' : 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5', 'Accept-Language': 'en,*;q=0.5' },
        redirect: 'follow',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await sleep(3_000);
        continue;
      }
      const type = response.headers.get('content-type') ?? '';
      // Read at most the cap and drop the rest, so one huge page or file cannot balloon memory.
      const limit = as === 'bytes' ? 700_000 : MAX_HTML;
      const buffer = await readCapped(response, limit);
      if (as === 'bytes') return { ok: response.ok, status: response.status, url: response.url, type, bytes: buffer };
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
      return { ok: response.ok, status: response.status, url: response.url, type, text };
    } catch (error) {
      if (attempt === 0) {
        await sleep(3_000);
        continue;
      }
      return { ok: false, status: 0, url, type: '', text: '', error: String(error?.cause?.code ?? error?.name ?? error) };
    } finally {
      release();
    }
  }
  return { ok: false, status: 0, url, type: '', text: '', error: 'retries exhausted' };
}

async function readCapped(response, limit) {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(Math.min(size, limit));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, out.length - offset);
    out.set(part, offset);
    offset += part.length;
    if (offset >= out.length) break;
  }
  return out;
}

/** An HTML page, honouring robots.txt. `blocked` = robots says no; `failed` = network/HTTP failure. */
async function getPage(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, failed: true, error: 'bad url' };
  }
  const rules = await robotsFor(parsed.origin);
  if (!L.robotsAllows(rules, parsed.pathname)) return { ok: false, blocked: true, error: 'robots.txt disallows' };
  const response = await rawFetch(url, 'text');
  if (!response.ok) return { ok: false, failed: true, error: response.error ?? `HTTP ${response.status}` };
  if (!/html|xml|text\/plain/i.test(response.type) && !/<html|<body/i.test(response.text.slice(0, 2000))) return { ok: false, error: `not html (${response.type})` };
  return { ok: true, url: response.url, html: response.text };
}

/** The site's homepage: https first, then http, with and without www. */
async function getHome(domain) {
  let lastError = null;
  let anyNetworkFailure = false;
  for (const url of [`https://${domain}/`, `https://www.${domain}/`, `http://www.${domain}/`, `http://${domain}/`]) {
    const page = await getPage(url);
    if (page.ok) return page;
    lastError = page.error;
    if (page.blocked) return page;
    if (page.failed) anyNetworkFailure = true;
    if (!/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|CERT|SSL|TLS|ERR_TLS|UNABLE_TO|DEPTH_ZERO|SELF_SIGNED|ECONNRESET|TimeoutError|AbortError|fetch failed|HTTP 40[34]/i.test(page.error ?? '')) break;
  }
  return { ok: false, failed: anyNetworkFailure, error: lastError };
}

/* ------------------------------ event sites ------------------------------- */

/** What an event's homepage says about who runs it. Cached across organizers and runs. */
async function eventSite(host, url) {
  if (siteCache.has(host)) return siteCache.get(host);
  if (pendingSites.has(host)) return pendingSites.get(host);
  const promise = readEventSite(host, url);
  pendingSites.set(host, promise);
  try {
    return await promise;
  } finally {
    pendingSites.delete(host);
  }
}
const pendingSites = new Map();

async function readEventSite(host, url) {
  let origin = null;
  try { origin = new URL(/^https?:/i.test(url ?? '') ? url : `http://${host}`).origin; } catch { /* none */ }
  let page = origin ? await getPage(`${origin}/`) : { ok: false, failed: true, error: 'bad url' };
  if (!page.ok && !page.blocked && origin?.startsWith('http:')) page = await getPage(`${origin.replace(/^http:/, 'https:')}/`);
  const record = page.ok
    ? {
        host,
        ok: true,
        finalUrl: page.url,
        identities: R.extractIdentities(page.html).slice(0, 12),
        organiserLinks: R.extractOrganiserLinks(page.html, page.url).slice(0, 8),
        linked: [...new Set([...R.linkedHosts(page.html, page.url)].map((h) => R.registrableDomain(h)))].slice(0, 400),
      }
    : { host, ok: false, error: page.error ?? 'unreadable', blocked: !!page.blocked };
  siteCache.set(host, record);
  appendFileSync(SITES, JSON.stringify(record) + '\n');
  return record;
}

/* --------------------------- organizer research --------------------------- */

function candidateDomains(group, organiserTargets) {
  const scores = new Map();
  const add = (domain, points, why) => {
    if (!domain || R.isSharedHost(domain)) return;
    const entry = scores.get(domain) ?? { domain, score: 0, why: new Set() };
    entry.score += points;
    entry.why.add(why);
    scores.set(domain, entry);
  };
  const tokens = R.distinctiveTokens(group.name).filter((t) => t.length >= 4);
  for (const event of group.events) {
    const mail = (event.email ?? '').split('@')[1]?.toLowerCase().trim();
    if (mail && !R.isFreeMailDomain(mail)) add(R.registrableDomain(mail), 2, 'event email domain');
    const host = R.hostOf(event.website);
    if (host) add(R.registrableDomain(host), 1, 'event website');
  }
  for (const target of organiserTargets) add(R.registrableDomain(target), 8, 'linked as organiser by an event site');
  for (const entry of scores.values()) {
    const label = entry.domain.split('.')[0].replace(/-/g, '');
    if (tokens.some((token) => label.includes(token))) entry.score += 6;
    entry.score = Math.min(entry.score, 30);
  }
  return [...scores.values()].sort((a, b) => b.score - a.score).slice(0, MAX_CANDIDATES);
}

/** "Europaplein 24, 1078 GZ Amsterdam, Postbus 77777" → drops the "<postcode> <city>" segment the lines below repeat. */
function tidyStreet(street, city) {
  const escaped = city ? city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null;
  const segments = street.split(/\s*,\s*/).filter((segment) => {
    if (!escaped || !/\d/.test(segment) || !segment.toLowerCase().includes(city.toLowerCase())) return true;
    return segment.replace(new RegExp(escaped, 'i'), '').trim().split(/\s+/).length > 2;
  });
  return [...new Set(segments)].join(', ') || street;
}

/** The country of a site on a country domain (".co.za" → South Africa); null for .com, .io … */
function siteCountry(host) {
  const tld = (host ?? '').split('.').pop() ?? '';
  if (tld.length !== 2 || R.officeFitsSite('__none__', host, COUNTRIES_BY_ISO)) return null;
  return COUNTRIES_BY_ISO[tld === 'uk' ? 'GB' : tld.toUpperCase()]?.name ?? null;
}

/** The same checks research applies now, for entries researched before they existed. */
function recheck(entry) {
  const host = R.hostOf(entry.website) ?? '';
  let office = entry.office ? { ...entry.office, street: tidyStreet(entry.office.street, entry.office.city) } : null;
  const sources = { ...entry.sources };
  if (office && !R.officeFitsSite(office.country, host, COUNTRIES_BY_ISO)) {
    office = null;
    delete sources.office;
  }
  let phone = entry.phone;
  if (phone && !R.phoneFitsOffice(phone, office?.country ?? siteCountry(host))) {
    phone = null;
    delete sources.phone;
  }
  return { ...entry, office, phone, sources };
}

function officeFrom(location) {
  const city = location.city ?? location.state;
  const street = tidyStreet([location.streetAddress, location.addressLine2].filter(Boolean).join(', '), city);
  if (!street || !city || !location.country) return null;
  return { street, city, postcode: location.postalCode ?? null, country: location.country };
}

async function downloadLogo(id, urls) {
  for (const url of urls.slice(0, 3)) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (!L.robotsAllows(await robotsFor(parsed.origin), parsed.pathname)) continue;
    const response = await rawFetch(url, 'bytes');
    if (!response.ok || !response.bytes) continue;
    const verdict = R.isSafeLogo(response.type, response.bytes);
    if (!verdict.ok) continue;
    const file = `${id}.${verdict.ext}`;
    writeFileSync(join(LOGO_DIR, file), response.bytes);
    return { file, source: response.url || url };
  }
  return null;
}

async function research(group) {
  const log = [];
  const urlByHost = new Map();
  for (const event of group.events) {
    const host = R.hostOf(event.website);
    if (host && !R.isSharedHost(host) && !urlByHost.has(host)) urlByHost.set(host, event.website);
  }
  const eventHosts = [...urlByHost.keys()];

  // "Organised by" links from the busiest event sites first.
  const organiserTargets = [];
  const leadTokens = R.distinctiveTokens(group.name).filter((t) => t.length >= 4);
  const linkedCounts = new Map();
  const ownEventDomains = new Set(eventHosts.map((h) => R.registrableDomain(h)));
  for (const site of await Promise.all(eventHosts.slice(0, 8).map((host) => eventSite(host, urlByHost.get(host))))) {
    for (const link of site.organiserLinks ?? []) {
      const target = R.hostOf(link.url);
      if (target && !R.isSharedHost(target)) organiserTargets.push(target);
    }
    // A domain carrying the organizer's name that several of its shows link to (a footer "informamarkets.com").
    for (const domain of site.linked ?? []) {
      if (ownEventDomains.has(domain) || R.isSharedHost(domain)) continue;
      const label = domain.split('.')[0].replace(/-/g, '');
      if (leadTokens.some((token) => label.includes(token))) linkedCounts.set(domain, (linkedCounts.get(domain) ?? 0) + 1);
    }
  }
  for (const [domain, count] of linkedCounts) if (count >= 2 || eventHosts.length < 2) organiserTargets.push(domain);

  let verified = null;
  let anyRead = false;
  let transientFailure = false;
  const blockedNamed = [];
  const tried = [];
  for (const candidate of candidateDomains(group, organiserTargets)) {
    const home = await getHome(candidate.domain);
    if (!home.ok) {
      tried.push(`${candidate.domain}: ${home.error}`);
      const namedDomain = leadTokens.some((token) => candidate.domain.split('.')[0].replace(/-/g, '').includes(token));
      if ((home.failed && !/ENOTFOUND|HTTP 404|HTTP 410/.test(home.error ?? '')) || home.blocked) {
        transientFailure = true;
        if (namedDomain) blockedNamed.push(`${candidate.domain} (${home.error})`);
      }
      continue;
    }
    anyRead = true;
    const finalHost = R.hostOf(home.url) ?? candidate.domain;
    const match = R.matchIdentity(group.name, R.extractIdentities(home.html), finalHost);
    // One of several show sites crediting its organizer in the footer is still a show site, not the organizer's.
    const label = R.registrableDomain(finalHost).split('.')[0].replace(/-/g, '');
    const isShowSite = (ownEventDomains.has(R.registrableDomain(finalHost)) || ownEventDomains.has(candidate.domain)) && ownEventDomains.size >= 3;
    const labelNamed = match.evidence.startsWith('domain ') && match.strength === 'strong'
      ? true
      : R.labelCarriesName(group.name, label) && !R.isCopyrightEvidence(match.evidence) && match.strength === 'strong';
    if (match.strength !== 'none' && isShowSite && !labelNamed) {
      tried.push(`${candidate.domain}: rejected — one of the organizer's show sites, not its own site (${match.evidence})`);
      continue;
    }
    tried.push(`${candidate.domain}: ${match.strength} — ${match.evidence}`);
    if (match.strength !== 'none') {
      // rxbitec.com → rxglobal.com/…: the landing page is the organizer's, the rest of that site is the parent's.
      // A rebrand lands on a site root ("/", "/en/"); a parent company lands on a page deep inside its own site.
      const landingPath = new URL(home.url).pathname.replace(/^\/([a-z]{2}(-[a-z]{2})?)?\/?$/i, '/');
      const redirected = R.registrableDomain(finalHost) !== candidate.domain && landingPath !== '/';
      verified = { domain: R.registrableDomain(finalHost), home, match, why: [...candidate.why], redirected, from: candidate.domain };
      break;
    }
  }

  const networkFailed = (transientFailure && !anyRead) || blockedNamed.length > 0;
  if (!verified) {
    return {
      catalogName: group.name,
      status: R.statusFor(null, networkFailed),
      events: group.events.length,
      reason: blockedNamed.length
        ? `likely official site blocked or unreachable: ${blockedNamed.join(', ')}`
        : networkFailed
          ? 'candidate sites could not be read (network/robots)'
          : 'no site found that identifies as this organizer',
      tried,
      researchedAt: TODAY,
    };
  }

  // Read the organizer's own pages.
  const { home } = verified;
  const pages = [{ url: home.url, kind: 'home', html: home.html }];
  const subpages = verified.redirected ? [] : L.findCandidatePages(home.html, home.url, MAX_SUBPAGES);
  if (verified.redirected) log.push(`${verified.from} redirects to ${home.url}: read that page only, not the parent site`);
  else if (!subpages.some((url) => L.pageKindOf(url, home.url) === 'contact')) {
    for (const path of L.FALLBACK_CONTACT_PATHS.slice(0, 2)) subpages.push(new URL(path, home.url).toString());
  }
  const wanted = [...new Set(subpages)].filter((url) => !R.isDepartmentPage(url) || /impressum|imprint|legal|mentions/i.test(url));
  for (const page of await Promise.all(wanted.slice(0, MAX_SUBPAGES + 1).map((url) => getPage(url)))) {
    if (page.ok && R.hostOf(page.url) && R.registrableDomain(R.hostOf(page.url)) === verified.domain) {
      pages.push({ url: page.url, kind: L.pageKindOf(page.url, home.url), html: page.html });
    }
  }

  const ownDomains = [verified.domain];
  const sources = {};
  const ld = pages.flatMap((page) => R.extractLdOrganizations(page.html).map((org) => ({ ...org, page: page.url })))
    .filter((org) => {
      const orgHost = R.hostOf(org.url);
      return (!orgHost || R.registrableDomain(orgHost) === verified.domain) && R.matchIdentity(group.name, [org.legalName, org.name].filter(Boolean), verified.domain).strength !== 'none';
    });

  const officialLd = ld.find((org) => org.legalName || org.name);
  const name = (officialLd?.legalName || officialLd?.name || group.name).trim();
  sources.name = officialLd ? officialLd.page : home.url;

  const website = verified.redirected && new URL(home.url).pathname.length > 1 ? home.url : new URL('/', home.url).toString();
  sources.website = home.url;

  // Office address: contact > legal > about > home; the organizer's own, printed in full.
  const rank = { contact: 0, locations: 1, legal: 2, about: 3, home: 4, other: 5 };
  let office = null;
  let officeScore = -1;
  for (const page of [...pages].sort((a, b) => rank[a.kind] - rank[b.kind])) {
    const locations = L.dedupeLocations([...L.extractJsonLdLocations(page.html), ...L.extractTextLocations(page.html)]);
    for (const location of locations) {
      if (L.isThirdPartyAddress(location, group.name, verified.domain)) continue;
      const candidate = officeFrom(location);
      if (!candidate) continue;
      const score = L.scoreLocation(location, page.kind).score - rank[page.kind];
      if (score > officeScore) {
        office = candidate;
        officeScore = score;
        sources.office = page.url;
      }
    }
  }
  if (office && !R.officeFitsSite(office.country, R.hostOf(home.url) ?? '', COUNTRIES_BY_ISO)) {
    log.push(`office dropped: ${office.city}, ${office.country} is not in the country of ${R.hostOf(home.url)}`);
    office = null;
    delete sources.office;
    officeScore = -1;
  }
  if (officeScore >= 0 && officeScore < 50) {
    log.push(`office dropped: low confidence (${officeScore})`);
    office = null;
    delete sources.office;
  }

  const ldPhone = officialLd?.telephone ?? null;
  let phone = R.pickPhone(pages.map((page) => ({ kind: page.kind, phones: R.extractPhones(page.html) })), ldPhone);
  const phoneCountry = office?.country ?? siteCountry(R.hostOf(home.url));
  if (phone && !R.phoneFitsOffice(phone, phoneCountry)) {
    log.push(`phone dropped: ${phone} is not a ${phoneCountry} number`);
    phone = null;
  }
  if (phone) {
    const key = phone.replace(/\D/g, '');
    sources.phone = (ldPhone && officialLd?.page) || pages.find((page) => R.extractPhones(page.html).some((p) => p.replace(/\D/g, '') === key))?.url || home.url;
  }

  const emails = [...(officialLd?.email ? [officialLd.email] : []), ...pages.flatMap((page) => R.extractEmails(page.html))];
  const email = R.pickBusinessEmail(emails, ownDomains);
  if (email) sources.email = pages.find((page) => page.html.toLowerCase().includes(email))?.url ?? officialLd?.page ?? home.url;

  const linkedinUrls = [...pages.flatMap((page) => R.linkedInLinks(page.html)), ...ld.flatMap((org) => org.sameAs)];
  const linkedin = R.pickLinkedIn(linkedinUrls, group.name);
  if (linkedin) {
    const slug = linkedin.split('/').slice(-2)[0];
    sources.linkedin = pages.find((page) => page.html.toLowerCase().includes(`/${slug}`))?.url ?? home.url;
  }

  const contactPage = pages.find((page) => page.kind === 'contact')?.url ?? null;
  if (contactPage) sources.contactPage = contactPage;

  const id = R.organizerId(name);
  const logoCandidates = [...(officialLd?.logo ? [new URL(officialLd.logo, home.url).toString()] : []), ...R.extractLogoCandidates(home.html, home.url)];
  const logoFile = await downloadLogo(id, [...new Set(logoCandidates)].filter((url) => !R.isLightVariantUrl(url) && !/favicon|apple-touch|\/icons?[-_.]/i.test(url)));
  if (logoFile) sources.logo = logoFile.source;

  // Which of this organizer's events an official site ties to it.
  const organizerLinked = new Set(pages.flatMap((page) => [...R.linkedHosts(page.html, page.url)].map((h) => R.registrableDomain(h))));
  const eventDomains = [];
  const unlinkedHosts = [];
  const verdicts = await mapLimit(eventHosts, 12, async (host) => {
    const reg = R.registrableDomain(host);
    if (reg === verified.domain) return { host, evidence: 'same domain as the organizer' };
    if (organizerLinked.has(reg)) return { host, evidence: "linked from the organizer's site" };
    const site = await eventSite(host, urlByHost.get(host));
    if (!site.ok) return { host, miss: site.error };
    if (site.linked.includes(verified.domain)) return { host, evidence: "event site links the organizer's site" };
    if (site.organiserLinks.some((link) => R.matchIdentity(group.name, [link.context], R.hostOf(link.url) ?? '').strength === 'strong')) return { host, evidence: 'event site credits the organizer' };
    if (R.matchIdentity(group.name, site.identities, '').strength === 'strong') return { host, evidence: 'event site identifies the organizer' };
    return { host, miss: 'no link or credit to the organizer' };
  });
  for (const verdict of verdicts) {
    if (verdict.evidence) eventDomains.push({ host: verdict.host, evidence: verdict.evidence });
    else unlinkedHosts.push(`${verdict.host}: ${verdict.miss}`);
  }

  const entry = {
    id,
    name,
    catalogNames: [group.name],
    eventDomains: eventDomains.map((d) => d.host),
    logo: logoFile ? `/images/find-shows/organizers/${logoFile.file}` : null,
    office,
    phone,
    email,
    website,
    linkedin,
    contactPage,
    verifiedAt: TODAY,
    sources,
  };

  return {
    catalogName: group.name,
    status: R.statusFor(entry, false),
    events: group.events.length,
    identity: verified.match.evidence,
    entry,
    eventEvidence: eventDomains,
    unlinkedHosts,
    redirectHandled: true,
    missing: R.DETAIL_FIELDS.filter((field) => !entry[field]),
    tried,
    log,
    researchedAt: TODAY,
  };
}

/* ------------------------------ batch runner ------------------------------ */

async function pool(items, worker) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        try {
          results.push(await worker(item));
        } catch (error) {
          results.push({ catalogName: item.name, status: 'FAILED', events: item.events.length, reason: `script error: ${error?.message ?? error}`, researchedAt: TODAY });
        }
      }
    })
  );
  return results;
}

function progress() {
  const counts = { COMPLETE: 0, PARTIAL: 0, UNAVAILABLE: 0, FAILED: 0, PENDING: 0 };
  for (const group of organizers) counts[state.get(group.name)?.status ?? 'PENDING'] += 1;
  return { organizers: organizers.length, ...counts, eventSitesRead: siteCache.size };
}

/** Records researched before redirects were handled: the accepted candidate is not the website's domain. */
function wasRedirected(record) {
  if (record.redirectHandled) return false;
  const accepted = (record.tried ?? []).map((line) => line.split(':')[0]).at(-1);
  const host = R.hostOf(record.entry?.website);
  return !!accepted && !!host && R.registrableDomain(host) !== accepted;
}

async function run() {
  let todo = organizers.filter((group) => {
    if (ONLY) return group.name === ONLY;
    const done = state.get(group.name);
    if (REDO_NAMES) return REDO_NAMES.has(group.name);
    if (REDO_REDIRECTED) return !!done?.entry && wasRedirected(done);
    return !done || (RETRY_FAILED && done.status === 'FAILED');
  });
  if (OFFSET) todo = todo.slice(OFFSET);
  if (LIMIT) todo = todo.slice(0, LIMIT);
  console.log(`${todo.length} organizers to research (${state.size} already done), batches of ${BATCH_SIZE}, concurrency ${CONCURRENCY}`);
  const started = Date.now();
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const batch = todo.slice(i, i + BATCH_SIZE);
    const results = await pool(batch, research);
    for (const record of results) {
      state.set(record.catalogName, record);
      appendFileSync(STATE, JSON.stringify(record) + '\n');
    }
    writeFileSync(join(OUT, 'progress.json'), JSON.stringify({ updatedAt: new Date().toISOString(), requests, ...progress() }, null, 2));
    const minutes = ((Date.now() - started) / 60000).toFixed(1);
    console.log(`batch ${i / BATCH_SIZE + 1}: ${Math.min(i + BATCH_SIZE, todo.length)}/${todo.length} · ${minutes} min · ${requests} requests · ${JSON.stringify(progress())}`);
  }
}

/* --------------------------------- report --------------------------------- */

const csv = (rows) => rows.map((row) => row.map((value) => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\n') + '\n';

function proposedRegistry() {
  const existing = JSON.parse(readFileSync(REGISTRY, 'utf8'));
  const byCatalog = new Map();
  for (const entry of existing) for (const name of entry.catalogNames) byCatalog.set(name, entry);
  const out = existing.map((entry) => ({ ...entry, catalogNames: [...entry.catalogNames], eventDomains: [...entry.eventDomains], sources: { ...entry.sources } }));
  const ids = new Set(out.map((entry) => entry.id));
  for (const record of state.values()) {
    if (!record.entry || !record.entry.eventDomains.length) continue;
    const fresh = recheck(record.entry);
    const current = out.find((entry) => entry.catalogNames.includes(record.catalogName));
    if (current) {
      // Preserve what is already verified; fill only what is missing.
      for (const field of ['logo', 'office', 'phone', 'email', 'website', 'linkedin', 'contactPage']) {
        if (!current[field] && fresh[field]) {
          current[field] = fresh[field];
          current.sources[field] = fresh.sources[field];
        }
      }
      current.eventDomains = [...new Set([...current.eventDomains, ...fresh.eventDomains])];
      continue;
    }
    let id = fresh.id;
    for (let n = 2; ids.has(id); n += 1) id = `${fresh.id}-${n}`;
    ids.add(id);
    const logo = fresh.logo && id !== fresh.id ? fresh.logo.replace(`/${fresh.id}.`, `/${id}.`) : fresh.logo;
    out.push({ ...fresh, id, logo, _logoFile: fresh.logo ? fresh.logo.split('/').pop() : null });
  }
  return out;
}

function coverage(registry) {
  const norm = (value) => value.toLowerCase().replace(/\s+/g, ' ').trim();
  let pages = 0;
  for (const event of findShowEvents) {
    const name = norm(event.organizer ?? '');
    if (!name) continue;
    let host = null;
    try { host = new URL(event.website).hostname.toLowerCase(); } catch { /* none */ }
    if (registry.some((o) => o.catalogNames.some((c) => norm(c) === name) && o.eventDomains.some((d) => host === d || host?.endsWith(`.${d}`)))) pages += 1;
  }
  return pages;
}

function report() {
  // Re-apply today's checks to entries researched under earlier rules, so counts match what would be applied.
  const records = organizers.map((group) => {
    const record = state.get(group.name) ?? { catalogName: group.name, status: 'PENDING', events: group.events.length };
    if (!record.entry) return record;
    const entry = recheck(record.entry);
    return { ...record, entry, status: R.statusFor(entry, false), missing: R.DETAIL_FIELDS.filter((field) => !entry[field]) };
  });
  const registry = proposedRegistry();
  const pages = coverage(registry);
  const currentPages = coverage(JSON.parse(readFileSync(REGISTRY, 'utf8')));
  const counts = progress();
  const enriched = records.filter((r) => r.entry && r.entry.eventDomains.length);
  const complete = enriched.filter((r) => r.status === 'COMPLETE');
  const partial = enriched.filter((r) => r.status === 'PARTIAL');
  const siteNoEvents = records.filter((r) => r.entry && !r.entry.eventDomains.length);
  const fieldCounts = Object.fromEntries(['logo', 'office', 'phone', 'email', 'website', 'linkedin'].map((f) => [f, enriched.filter((r) => r.entry[f]).length]));

  writeFileSync(join(OUT, 'proposed-organizers.json'), JSON.stringify(registry.map(({ _logoFile, ...entry }) => entry), null, 2) + '\n');
  writeFileSync(
    join(OUT, 'organizers.csv'),
    csv([
      ['catalog_name', 'status', 'events', 'official_name', 'website', 'logo', 'street', 'city', 'postcode', 'country', 'phone', 'email', 'linkedin', 'event_domains_tied', 'missing', 'identity_evidence', 'reason'],
      ...records.map((r) => [r.catalogName, r.status, r.events, r.entry?.name, r.entry?.website, r.entry?.logo, r.entry?.office?.street, r.entry?.office?.city, r.entry?.office?.postcode, r.entry?.office?.country, r.entry?.phone, r.entry?.email, r.entry?.linkedin, r.entry?.eventDomains.join(' '), (r.missing ?? []).join(' '), r.identity, r.reason]),
    ])
  );
  writeFileSync(
    join(OUT, 'unresolved.csv'),
    csv([
      ['catalog_name', 'status', 'events', 'reason', 'candidates_tried'],
      ...records.filter((r) => !r.entry || !r.entry.eventDomains.length).map((r) => [r.catalogName, r.status, r.events, r.reason ?? (r.entry ? 'official site verified, but no event site ties a catalog event to it' : ''), (r.tried ?? []).join(' | ')]),
    ])
  );
  writeFileSync(
    join(OUT, 'missing-fields.csv'),
    csv([['catalog_name', 'status', 'website', 'missing_fields', 'notes'], ...enriched.filter((r) => r.missing?.length).map((r) => [r.catalogName, r.status, r.entry.website, r.missing.join(' '), (r.log ?? []).join(' | ')])])
  );

  const reasons = new Map();
  for (const r of records.filter((r) => !r.entry || !r.entry.eventDomains.length)) {
    const key = r.status === 'PENDING' ? 'not yet researched' : r.reason ?? 'official site verified, but no event site ties a catalog event to it';
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }

  const md = `# Organizer Details enrichment — verification report

Generated ${new Date().toISOString()} · ${requests ? `${requests} requests this run · ` : ''}research stays in reports/organizer-enrichment/ until \`--apply\`.

| Measure | Count |
|---|---|
| Total events in the catalog (public event pages) | ${findShowEvents.length} |
| Events with no organizer named | ${findShowEvents.filter((e) => !(e.organizer ?? '').trim()).length} |
| Total unique organizers | ${organizers.length} |
| Researched so far | ${organizers.length - counts.PENDING} |
| Organizers successfully enriched (official site verified and tied to ≥1 event) | ${enriched.length} |
| — with complete details (logo, office, phone, email, website, LinkedIn) | ${complete.length} |
| — with partially available details | ${partial.length} |
| Official site verified but no event tied to it by an official site | ${siteNoEvents.length} |
| Organizers with unavailable information (no site identifies as them) | ${counts.UNAVAILABLE} |
| Organizers whose sites could not be read (network/robots — retryable) | ${counts.FAILED} |
| Event pages showing verified organizer details today | ${currentPages} |
| Event pages that will show verified organizer details after apply | ${pages} |

Fields among enriched organizers: ${Object.entries(fieldCounts).map(([f, n]) => `${f} ${n}`).join(' · ')}

## Remaining unresolved, by reason

${[...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `- ${n} — ${reason}`).join('\n')}

## Files

- proposed-organizers.json — the registry as it would be after apply (existing entries preserved, only empty fields filled)
- organizers.csv — every organizer, status, values and evidence
- missing-fields.csv — enriched organizers with fields the official sites do not publish
- unresolved.csv — organizers not enriched, with every candidate site tried and why it was rejected
- logos/ — downloaded logos (SVGs with script or external references rejected)
`;
  writeFileSync(join(OUT, 'summary.md'), md);
  console.log(md);
}

/* ---------------------------------- apply --------------------------------- */

function apply() {
  const registry = proposedRegistry();
  mkdirSync(PUBLIC_LOGOS, { recursive: true });
  let copied = 0;
  for (const entry of registry) {
    if (!entry._logoFile) continue;
    const target = entry.logo.split('/').pop();
    copyFileSync(join(LOGO_DIR, entry._logoFile), join(PUBLIC_LOGOS, target));
    copied += 1;
  }
  writeFileSync(REGISTRY, JSON.stringify(registry.map(({ _logoFile, ...entry }) => entry), null, 2) + '\n');
  console.log(`Registry written: ${registry.length} organizers, ${copied} logos copied to public/images/find-shows/organizers/.`);
}

if (STATUS_ONLY) console.log(JSON.stringify(progress(), null, 2));
else if (APPLY) apply();
else {
  if (!REPORT_ONLY) await run();
  report();
}
