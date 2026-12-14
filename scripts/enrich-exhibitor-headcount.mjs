/**
 * Exact headcount (EventExhibitor.employeeCount) and, where still blank, the
 * founding year for a show's exhibitors.
 *
 * Why: scripts/enrich-exhibitor-firmographics.mjs fills founded and an
 * employee *range* from the company's own site and Wikidata. The profile
 * wants an exact number, which those sources rarely state. Three sources, in
 * order of authority:
 *
 *   1. Companies House (UK register). The company's filed accounts state the
 *      average number of employees as a tagged inline-XBRL figure. The match is
 *      made through the registration number printed on the company's own
 *      website, or an exact legal-name match — see lib/exhibitors/companies-house.ts.
 *      The incorporation date fills `founded` only when it is still blank: a
 *      company's own "founded in" wins, because incorporation can postdate it
 *      (a re-registration, a new holding company).
 *   2. Wikidata P1128 for the entities the firmographics run already matched.
 *   3. An exact phrase the site pass already stored ("a team of 14",
 *      schema.org numberOfEmployees). Bounds ("over 50") are never a count.
 *
 * employeeRange is re-derived from an exact count so the two never disagree.
 * Nothing is invented: an exhibitor no source answers for keeps a null count.
 *
 * Usage:
 *   node --env-file=.env scripts/enrich-exhibitor-headcount.mjs            # dry run + report
 *   node --env-file=.env scripts/enrich-exhibitor-headcount.mjs --apply    # write to the DB
 *   node --env-file=.env scripts/enrich-exhibitor-headcount.mjs --event <slug> --limit 20
 *   node --env-file=.env scripts/enrich-exhibitor-headcount.mjs --phase=evidence  # skip network passes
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

const ch = await import('file://' + join(ROOT, 'lib/exhibitors/companies-house.ts').replace(/\\/g, '/'));
const { employeeBucket, visibleText } = await import(
  'file://' + join(ROOT, 'lib/exhibitors/firmographics.ts').replace(/\\/g, '/')
);

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const EVENT_SLUG = flag('--event', 'bett-show-london-2027-01-20');
const LIMIT = Number(flag('--limit', 0)) || 0;
const PHASE = (args.find((a) => a.startsWith('--phase='))?.split('=')[1] ?? 'all').toLowerCase();

const CH_BASE = 'https://find-and-update.company-information.service.gov.uk';
const UA = process.env.FETCH_USER_AGENT ?? 'Mozilla/5.0 (compatible; PrismconnexCRM/1.0; exhibitor headcount enrichment)';
const WIKIDATA_UA =
  process.env.WIKIDATA_USER_AGENT ?? 'PrismconnexCRM/1.0 (trade-show exhibitor firmographics; +https://prismconnex.com)';
const TIMEOUT_MS = 15_000;
/** Companies House allows 600 requests per five minutes; stay well under. */
const CH_DELAY_MS = 600;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const prisma = new PrismaClient();

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

async function fetchText(url, { accept = 'text/html,application/xhtml+xml', ua = UA } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: controller.signal, headers: { 'user-agent': ua, accept } });
    if (!res.ok) return { ok: false, status: res.status, text: '', url: res.url || url };
    return { ok: true, status: res.status, text: (await res.text()).slice(0, 3_000_000), url: res.url || url };
  } catch (error) {
    return { ok: false, status: 0, text: '', url, error: error?.name ?? 'error' };
  } finally {
    clearTimeout(timer);
  }
}

let lastCh = 0;
async function chGet(path) {
  const wait = lastCh + CH_DELAY_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCh = Date.now();
  const url = path.startsWith('http') ? path : CH_BASE + path;
  let res = await fetchText(url);
  // Transient failures (timeouts, 5xx, rate limits) are retried: falling back
  // to an older accounts document after a dropped request would store last
  // year's headcount as if it were current.
  for (let attempt = 1; attempt <= 3 && !res.ok && res.status !== 404; attempt += 1) {
    await sleep(res.status === 429 ? 30_000 : 3_000 * attempt);
    res = await fetchText(url);
  }
  return res;
}

/* -------------------------------------------------------------------------- */
/* The company's own site: registration number and visible text               */
/* -------------------------------------------------------------------------- */

const LEGAL_PAGE = /\/(privacy|privacy-policy|terms|terms-and-conditions|terms-of-use|legal|imprint|impressum|contact|contact-us|cookies?|cookie-policy|about|about-us)\/?$/i;

async function readSiteForRegistration(websiteUrl) {
  const home = await fetchText(websiteUrl);
  if (!home.ok) return { numbers: [], text: '', failure: home.error ?? `http ${home.status}` };
  const base = home.url;
  const baseHost = hostOf(base);
  const links = [];
  for (const m of home.text.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1], base);
      if (hostOf(u.toString()) !== baseHost || !LEGAL_PAGE.test(u.pathname)) continue;
      u.hash = '';
      if (!links.includes(u.toString())) links.push(u.toString());
    } catch {}
  }
  // Terms and privacy pages are where the registered name and number live.
  links.sort((a, b) => rank(a) - rank(b));
  function rank(u) {
    return /terms|legal|imprint/i.test(u) ? 0 : /privacy/i.test(u) ? 1 : /contact/i.test(u) ? 2 : 3;
  }

  let text = visibleText(home.text);
  let numbers = ch.extractCompanyNumbers(text);
  for (const link of links.slice(0, 3)) {
    if (numbers.length) break;
    const page = await fetchText(link);
    if (!page.ok) continue;
    const pageText = visibleText(page.text);
    text += ' ' + pageText;
    numbers = ch.extractCompanyNumbers(pageText);
  }
  return { numbers, text, failure: null };
}

/* -------------------------------------------------------------------------- */
/* Companies House                                                             */
/* -------------------------------------------------------------------------- */

async function registerProfile(number) {
  const res = await chGet(`/company/${number}`);
  return res.ok ? { number, ...ch.parseCompanyProfile(res.text) } : null;
}

async function matchRegister(row, site) {
  const host = hostOf(row.websiteUrl);

  for (const number of site.numbers.slice(0, 3)) {
    const profile = await registerProfile(number);
    // A school or an investment vehicle printing its number on the exhibitor's
    // site is the owner, not the exhibiting business — its incorporation year
    // and payroll would describe something else.
    if (profile?.name && /\b(school|academy trust|capital)\b/i.test(profile.name)) continue;
    if (profile?.name && ch.registerNameFits(profile.name, row.companyName, host)) {
      return { ...profile, how: 'number on website' };
    }
  }

  const search = await chGet(`/search/companies?q=${encodeURIComponent(row.companyName)}`);
  if (!search.ok) return null;
  const exact = ch.parseSearchResults(search.text).filter((hit) => hit.active && ch.sameCompanyName(hit.name, row.companyName));
  if (exact.length !== 1) return null;
  const hit = exact[0];
  const siteText = ` ${ch.normalizeCompanyName(site.text)} `;
  // The registered name WITH its legal form ("B Squared Ltd"). The bare brand
  // appearing on its own site proves nothing — every brand does that.
  const registered = ch.normalizeCompanyName(hit.name);
  const nameOnSite = siteText.includes(` ${registered} limited `) || siteText.includes(` ${registered} ltd `);
  if (!ch.hasLegalSuffix(row.companyName) && !nameOnSite) return null;

  const profile = await registerProfile(hit.number);
  if (!profile || /dissolved|liquidation/i.test(profile.status ?? '')) return null;
  return { ...profile, how: ch.hasLegalSuffix(row.companyName) ? 'legal name' : 'name on website' };
}

async function latestAverageEmployees(number) {
  const history = await chGet(`/company/${number}/filing-history?type=accounts`);
  if (!history.ok) return null;
  for (const doc of ch.parseAccountsDocuments(history.text).slice(0, 3)) {
    const res = await chGet(doc.href);
    // A document that could not be read is not a document without the figure.
    if (!res.ok) return null;
    const avg = ch.parseAverageEmployees(res.text);
    if (avg && avg.count > 0) return { ...avg, document: doc.description };
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Wikidata P1128                                                              */
/* -------------------------------------------------------------------------- */

async function wikidataCount(qid) {
  const url = `https://www.wikidata.org/w/api.php?${new URLSearchParams({
    action: 'wbgetentities', ids: qid, props: 'claims', format: 'json',
  })}`;
  const res = await fetchText(url, { accept: 'application/json', ua: WIKIDATA_UA });
  await sleep(1_100);
  if (!res.ok) return null;
  let data;
  try {
    data = JSON.parse(res.text);
  } catch {
    return null;
  }
  const claims = (data.entities?.[qid]?.claims?.P1128 ?? []).filter((c) => c.rank !== 'deprecated');
  // Preferred rank first, else the claim with the latest point-in-time (P585).
  const pointInTime = (c) => c.qualifiers?.P585?.[0]?.datavalue?.value?.time ?? '';
  const best = claims.find((c) => c.rank === 'preferred') ?? [...claims].sort((a, b) => pointInTime(b).localeCompare(pointInTime(a)))[0];
  const amount = Number(best?.mainsnak?.datavalue?.value?.amount);
  if (!Number.isFinite(amount) || amount < 1) return null;
  return { count: Math.round(amount), asOf: pointInTime(best).slice(1, 11) || null };
}

/* -------------------------------------------------------------------------- */

function line(field, said, origin) {
  return `${field}: ${String(said).replace(/\s+/g, ' ').trim()} | source: ${origin}`;
}

function withLine(evidence, field, newLine) {
  return [...evidence.filter((l) => !l.startsWith(`${field}:`)), newLine];
}

function addSource(current, origin) {
  const parts = (current ?? '').split(' + ').map((s) => s.trim()).filter(Boolean);
  if (!parts.includes(origin)) parts.push(origin);
  return parts.join(' + ');
}

async function main() {
  const rows = await prisma.eventExhibitor.findMany({
    where: { eventSlug: EVENT_SLUG },
    select: {
      id: true, companyName: true, websiteUrl: true, country: true, founded: true,
      employeeRange: true, employeeCount: true, firmographicsEvidence: true, firmographicsSource: true,
    },
    orderBy: { companyName: 'asc' },
    ...(LIMIT ? { take: LIMIT } : {}),
  });
  console.log(`${rows.length} exhibitors for ${EVENT_SLUG}${APPLY ? '' : ' (dry run — pass --apply to write)'}`);

  /** id → { founded?, count?, updates } */
  const plan = new Map();
  const report = [];
  const state = (row) => {
    if (!plan.has(row.id)) {
      plan.set(row.id, {
        row,
        founded: row.founded,
        employeeCount: row.employeeCount,
        employeeRange: row.employeeRange,
        evidence: [...row.firmographicsEvidence],
        source: row.firmographicsSource,
        notes: [],
        changed: false,
      });
    }
    return plan.get(row.id);
  };

  /* Phase 1 — Companies House ------------------------------------------- */
  if (PHASE === 'all' || PHASE === 'companies-house') {
    const uk = rows.filter((row) => {
      if (!row.websiteUrl) return false;
      const host = hostOf(row.websiteUrl) ?? '';
      return !row.country || /united kingdom|^uk$|england|scotland|wales|northern ireland/i.test(row.country) || host.endsWith('.uk');
    });
    console.log(`\nCompanies House pass: ${uk.length} UK or unknown-country exhibitors (serial, throttled)`);
    let done = 0;
    for (const row of uk) {
      done += 1;
      if (done % 20 === 0) console.log(`  …${done}/${uk.length}`);
      const site = await readSiteForRegistration(row.websiteUrl);
      let match = null;
      try {
        match = await matchRegister(row, site);
      } catch (error) {
        console.warn(`  ${row.companyName}: ${error?.message ?? error}`);
      }
      if (!match) continue;
      const s = state(row);
      const origin = `companies-house:${match.number}`;
      s.notes.push(`CH ${match.number} ${match.name} (${match.how})`);

      if (!s.founded && match.incorporatedYear) {
        s.founded = match.incorporatedYear;
        s.evidence = withLine(s.evidence, 'founded', line('founded', `incorporated on ${match.incorporatedOn} as ${match.name} (company ${match.number})`, origin));
        s.source = addSource(s.source, origin);
        s.changed = true;
      }

      const avg = await latestAverageEmployees(match.number);
      // One or two "employees" in an established company's accounts is the
      // directors of a holding or non-trading entity, not the business a
      // visitor meets at the stand. Only a young company is believed that small.
      const young = match.incorporatedYear && Number(match.incorporatedYear) >= new Date().getFullYear() - 3;
      if (avg && avg.count <= 2 && !young) {
        s.notes.push(`accounts say ${avg.count} — ignored (holding/director-only entity)`);
      } else if (avg) {
        s.employeeCount = avg.count;
        s.employeeRange = employeeBucket(avg.count);
        s.countFrom = 'companies-house';
        s.evidence = withLine(
          s.evidence,
          'employees',
          line('employees', `average ${avg.count} employees in filed accounts${avg.periodEnd ? ` for the year to ${avg.periodEnd}` : ''} (${match.name}, company ${match.number})`, origin)
        );
        s.source = addSource(s.source, origin);
        s.changed = true;
      }
    }
  }

  /* Phase 2 — Wikidata P1128 for already-matched entities ---------------- */
  if (PHASE === 'all' || PHASE === 'wikidata') {
    const candidates = rows.filter((row) => {
      const s = plan.get(row.id);
      if ((s?.employeeCount ?? row.employeeCount) != null && s?.countFrom === 'companies-house') return false;
      return row.firmographicsEvidence.some((l) => /source: wikidata:Q\d+/i.test(l));
    });
    console.log(`\nWikidata pass: ${candidates.length} exhibitors with a matched Wikidata entity`);
    for (const row of candidates) {
      const s = state(row);
      if (s.countFrom === 'companies-house') continue;
      const qid = row.firmographicsEvidence.map((l) => l.match(/source: wikidata:(Q\d+)/i)?.[1]).find(Boolean);
      const hit = await wikidataCount(qid);
      if (!hit) continue;
      s.employeeCount = hit.count;
      s.employeeRange = employeeBucket(hit.count);
      s.countFrom = 'wikidata';
      s.evidence = withLine(
        s.evidence,
        'employees',
        line('employees', `${hit.count.toLocaleString('en-GB')} employees on Wikidata${hit.asOf ? ` (as of ${hit.asOf})` : ''}`, `wikidata:${qid}`)
      );
      s.source = addSource(s.source, `wikidata:${qid}`);
      s.notes.push(`Wikidata ${qid}`);
      s.changed = true;
    }
  }

  /* Phase 3 — exact phrases already stored from the company's own site ---- */
  if (PHASE === 'all' || PHASE === 'evidence') {
    for (const row of rows) {
      const s = state(row);
      if (s.countFrom) continue;
      const evidence = s.evidence.find((l) => l.startsWith('employees:'));
      if (!evidence || /source: (wikidata|companies-house):/i.test(evidence)) continue;
      const said = evidence.slice('employees:'.length).split(' | source: ')[0];
      const count = ch.exactCountFromEvidence(said);
      if (!count) continue;
      s.employeeCount = count;
      s.employeeRange = employeeBucket(count);
      s.countFrom = 'site';
      s.notes.push('own site');
      s.changed = s.changed || count !== row.employeeCount;
    }
  }

  /* Write + report -------------------------------------------------------- */
  let writes = 0;
  for (const s of plan.values()) {
    if (!s.changed) continue;
    writes += 1;
    report.push({
      company: s.row.companyName,
      founded: s.founded ?? '',
      employeeCount: s.employeeCount ?? '',
      employeeRange: s.employeeRange ?? '',
      via: s.notes.join('; '),
    });
    if (APPLY) {
      await prisma.eventExhibitor.update({
        where: { id: s.row.id },
        data: {
          founded: s.founded,
          employeeCount: s.employeeCount,
          employeeRange: s.employeeRange,
          firmographicsEvidence: s.evidence,
          firmographicsSource: s.source,
        },
      });
    }
  }

  const after = await prisma.eventExhibitor.findMany({
    where: { eventSlug: EVENT_SLUG },
    select: { founded: true, employeeCount: true, employeeRange: true },
  });
  console.log(`\n${writes} rows ${APPLY ? 'updated' : 'would change'}.`);
  console.log(
    `Coverage now${APPLY ? '' : ' (before this dry run)'}: founded ${after.filter((r) => r.founded).length}/${after.length}, ` +
      `exact headcount ${after.filter((r) => r.employeeCount != null).length}, ` +
      `employee range ${after.filter((r) => r.employeeRange).length}`
  );

  const dir = join(ROOT, 'reports', 'exhibitor-firmographics');
  mkdirSync(dir, { recursive: true });
  const csv = ['company,founded,employeeCount,employeeRange,via']
    .concat(report.map((r) => [r.company, r.founded, r.employeeCount, r.employeeRange, r.via].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')))
    .join('\n');
  writeFileSync(join(dir, `${EVENT_SLUG}-headcount.csv`), csv + '\n');
  console.log(`Report: reports/exhibitor-firmographics/${EVENT_SLUG}-headcount.csv`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
