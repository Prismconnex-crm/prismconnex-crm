/**
 * Fills EventExhibitor.founded and .employeeRange for a show's exhibitors.
 *
 * Why: the BETT profile's Founded and Employee range cards read "Not available"
 * for all 316 exhibitors. The show directory publishes neither field, and of
 * the 296 DiscoveryCompany rows these exhibitors match, `founded` is set on
 * none and `employeeRange` on two.
 *
 * Two sources, in this order:
 *   1. the company's own website — homepage and about page, schema.org markup
 *      first and the page's own sentences second;
 *   2. Wikidata, for whatever that left empty — public structured claims
 *      (inception P571, employees P1128), accepted only when the entity is
 *      verifiably the same company (official website matches, or the names
 *      match and nothing contradicts it).
 *
 * What it does NOT do: invent a year or a headcount. A company neither source
 * answers for keeps a null column and the card keeps saying "Not available" —
 * the same contract the industry classifier works under, for the same reason:
 * someone deciding who to meet at a show would act on these numbers.
 *
 * Rules live in lib/exhibitors/firmographics.ts (shared with the app, tested
 * offline in tests/integration/exhibitor-firmographics.test.ts).
 *
 * Usage:
 *   node --env-file=.env scripts/enrich-exhibitor-firmographics.mjs                  # dry run + report
 *   node --env-file=.env scripts/enrich-exhibitor-firmographics.mjs --apply          # write to the DB
 *   node --env-file=.env scripts/enrich-exhibitor-firmographics.mjs --limit 100      # first N rows only
 *   node --env-file=.env scripts/enrich-exhibitor-firmographics.mjs --phase=wikidata # skip the site pass
 *   node --env-file=.env scripts/enrich-exhibitor-firmographics.mjs --event <slug>   # another show
 *   node --env-file=.env scripts/enrich-exhibitor-firmographics.mjs --refetch        # re-visit sites already checked
 *   node --env-file=.env scripts/enrich-exhibitor-firmographics.mjs --revert         # clear the columns
 *
 * Resumable: the site pass skips rows with firmographicsCheckedAt set unless
 * --refetch, and the Wikidata pass only looks at rows still missing a field, so
 * an interrupted run continues where it stopped.
 */
import { PrismaClient } from '@prisma/client';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// The rules are TypeScript and shared with the app; strip types on import
// rather than keeping a second copy that could drift.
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

const {
  extractFirmographics,
  mergeFirmographics,
  matchWikidataCandidate,
  wikidataYear,
  wikidataEmployeeRange,
} = await import('file://' + join(ROOT, 'lib/exhibitors/firmographics.ts').replace(/\\/g, '/'));

const DEFAULT_EVENT_SLUG = 'bett-show-london-2027-01-20';
const TIMEOUT_MS = 12_000;
const CONCURRENCY = 6;
const MAX_HTML = 400_000;
/** Never send the operator's address to a few hundred third-party sites. */
const USER_AGENT =
  process.env.FETCH_USER_AGENT ?? 'PrismconnexCRM/1.0 (exhibitor firmographics enrichment)';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const REVERT = args.includes('--revert');
const REFETCH = args.includes('--refetch');
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const LIMIT = Number(flag('--limit', 0)) || 0;
const EVENT_SLUG = flag('--event', DEFAULT_EVENT_SLUG);
/** site | wikidata | all. The Wikidata pass only fills what the sites left empty. */
const PHASE = (args.find((arg) => arg.startsWith('--phase='))?.split('=')[1] ?? 'all').toLowerCase();

/**
 * One stored evidence line: which field, what was said, and where it was said.
 * Prefixed by field because the array is sparse — a row can carry employee
 * evidence and no founding evidence — and suffixed with its origin so the
 * profile's hover can name the source without a second column.
 */
function evidenceLine(field, text, origin) {
  return `${field}: ${String(text).replace(/\s+/g, ' ').trim()} | source: ${origin}`;
}

const prisma = new PrismaClient();

/**
 * Pages worth a request after the homepage, strongest first.
 *
 * An "About us" page states a founding year where a homepage hero rarely does,
 * and a careers or team page is where a headcount usually appears ("join our
 * team of 40"). At most two extra pages per site: the gain past that is small
 * and the cost is someone else's bandwidth.
 */
const EXTRA_PAGE_PATTERNS = [
  /\/(about(?:-us|us)?|company|our-(?:story|company|history)|who-we-are|history|uber-uns|a-propos|chi-siamo|sobre-nos)\/?$/i,
  /\/(careers?|jobs|work-(?:with|for)-us|join-us|our-team|team|people|meet-the-team)\/?$/i,
];
const MAX_EXTRA_PAGES = 2;

function absoluteUrl(href, base) {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

/**
 * The extra pages a homepage links to, strongest kind first and at most
 * MAX_EXTRA_PAGES of them.
 */
function findExtraUrls(html, baseUrl) {
  const base = new URL(baseUrl);
  const byPattern = EXTRA_PAGE_PATTERNS.map(() => []);
  const anchors = html.match(/<a\b[^>]*href\s*=\s*["'][^"']+["'][^>]*>/gi) ?? [];

  for (const anchor of anchors) {
    const href = anchor.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || /^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
    const resolved = absoluteUrl(href, baseUrl);
    if (!resolved) continue;
    const url = new URL(resolved);
    // Same site only. An "About" link pointing at a parent group's site would
    // credit this company with someone else's founding year.
    if (url.hostname.replace(/^www\./i, '') !== base.hostname.replace(/^www\./i, '')) continue;
    const rank = EXTRA_PAGE_PATTERNS.findIndex((pattern) => pattern.test(url.pathname));
    if (rank < 0) continue;
    url.hash = '';
    const clean = url.toString();
    if (!byPattern[rank].includes(clean)) byPattern[rank].push(clean);
  }

  // Shortest path wins within a kind: /about beats /about/our-team-and-offices.
  return byPattern
    .flatMap((group) => group.sort((a, b) => new URL(a).pathname.length - new URL(b).pathname.length).slice(0, 1))
    .slice(0, MAX_EXTRA_PAGES);
}

async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
    });
    if (!response.ok) return { ok: false, status: response.status, html: null, finalUrl: url };
    const type = response.headers.get('content-type') ?? '';
    if (!/text\/html|application\/xhtml/i.test(type)) {
      return { ok: false, status: response.status, html: null, finalUrl: response.url || url };
    }
    const html = (await response.text()).slice(0, MAX_HTML);
    return { ok: true, status: response.status, html, finalUrl: response.url || url };
  } catch (error) {
    return { ok: false, status: 0, html: null, finalUrl: url, error: error?.name ?? 'error' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One exhibitor: homepage, then the about and careers pages it links to.
 * Results are merged about-first, because that page's prose is the better
 * source; the homepage is read last.
 */
async function readSite(websiteUrl) {
  const home = await fetchHtml(websiteUrl);
  if (!home.ok || !home.html) {
    return { founded: null, employeeRange: null, pages: [], failure: home.error ?? `http ${home.status}` };
  }

  const pages = [];
  for (const extraUrl of findExtraUrls(home.html, home.finalUrl)) {
    if (extraUrl === home.finalUrl) continue;
    const extra = await fetchHtml(extraUrl);
    if (extra.ok && extra.html) {
      pages.push({ url: extra.finalUrl, result: extractFirmographics(extra.html) });
    }
  }
  pages.push({ url: home.finalUrl, result: extractFirmographics(home.html) });

  const merged = mergeFirmographics(pages.map((page) => page.result));
  // The page each kept value came from, for firmographicsSource.
  const foundedPage = pages.find((page) => page.result.founded === merged.founded && merged.founded);
  const employeePage = pages.find(
    (page) => page.result.employeeRange === merged.employeeRange && merged.employeeRange
  );

  return {
    ...merged,
    pages,
    sourceUrl: (foundedPage ?? employeePage)?.url ?? home.finalUrl,
    failure: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Wikidata — second pass, for sites that published neither field              */
/* -------------------------------------------------------------------------- */

/**
 * Wikidata asks for a descriptive user agent and one request at a time. Both
 * are honoured here: the whole pass is serial with a pause between calls, and
 * a 429 backs off rather than hammering. 100 companies take about four
 * minutes, which is the price of being a good citizen on a free API.
 */
const WIKIDATA_UA =
  process.env.WIKIDATA_USER_AGENT ??
  'PrismconnexCRM/1.0 (trade-show exhibitor firmographics; +https://prismconnex.com)';
const WIKIDATA_DELAY_MS = 1_100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function wikidataApi(params, attempt = 0) {
  const url = `https://www.wikidata.org/w/api.php?${new URLSearchParams({ format: 'json', ...params })}`;
  const response = await fetch(url, { headers: { 'user-agent': WIKIDATA_UA } });
  if (response.status === 429 || response.status === 503) {
    if (attempt >= 3) return null;
    await sleep(5_000 * (attempt + 1));
    return wikidataApi(params, attempt + 1);
  }
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    // Wikidata answers a rate limit with plain text ("You are making too many
    // requests"), which is not an error worth failing the run over.
    if (attempt >= 3) return null;
    await sleep(5_000 * (attempt + 1));
    return wikidataApi(params, attempt + 1);
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

function claimValues(entity, prop) {
  return (entity.claims?.[prop] ?? [])
    .filter((claim) => claim.rank !== 'deprecated')
    .map((claim) => claim.mainsnak?.datavalue?.value)
    .filter(Boolean);
}

/** Preferred rank first: a company with a current and a historic headcount states which is which. */
function bestClaim(entity, prop) {
  const claims = (entity.claims?.[prop] ?? []).filter((claim) => claim.rank !== 'deprecated');
  const preferred = claims.find((claim) => claim.rank === 'preferred');
  return (preferred ?? claims[0])?.mainsnak?.datavalue?.value ?? null;
}

/**
 * The Wikidata entity for one exhibitor, or null. Searches the company name,
 * and the brand half of its domain as well when the two differ — "Microsoft
 * WorldWide Education" finds nothing, "microsoft" finds Microsoft, and the
 * domain check then confirms it really is the same company.
 */
async function lookupWikidata(name, websiteUrl) {
  const host = hostOf(websiteUrl);
  const searches = [name];
  const brand = host?.split('.')[0];
  if (brand && brand !== name.toLowerCase().replace(/[^a-z0-9]/gi, '')) searches.push(brand);

  const ids = [];
  for (const term of searches) {
    const found = await wikidataApi({
      action: 'wbsearchentities',
      search: term,
      language: 'en',
      type: 'item',
      limit: '7',
    });
    await sleep(WIKIDATA_DELAY_MS);
    for (const hit of found?.search ?? []) if (!ids.includes(hit.id)) ids.push(hit.id);
  }
  if (!ids.length) return null;

  const got = await wikidataApi({
    action: 'wbgetentities',
    ids: ids.slice(0, 12).join('|'),
    props: 'claims|labels|aliases',
    languages: 'en',
  });
  await sleep(WIKIDATA_DELAY_MS);
  const entities = got?.entities ?? {};

  let nameMatch = null;
  for (const id of ids) {
    const entity = entities[id];
    if (!entity) continue;
    const candidate = {
      id,
      label: entity.labels?.en?.value ?? null,
      aliases: (entity.aliases?.en ?? []).map((alias) => alias.value),
      sites: claimValues(entity, 'P856').map((value) => hostOf(String(value))).filter(Boolean),
      claimProps: Object.keys(entity.claims ?? {}),
    };

    const how = matchWikidataCandidate(candidate, { name, host });
    if (!how) continue;

    const inception = bestClaim(entity, 'P571');
    const employees = bestClaim(entity, 'P1128');
    const result = {
      id,
      how,
      label: candidate.label,
      founded: wikidataYear(inception?.time, inception?.precision ?? 0),
      employeeRange: wikidataEmployeeRange(employees?.amount),
    };

    if (how === 'domain') return result;
    // A name match is kept only if nothing stronger turns up in the rest of
    // the list.
    if (!nameMatch) nameMatch = result;
  }

  return nameMatch;
}

async function mapWithConcurrency(items, worker, limit) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function main() {
  if (REVERT) {
    const cleared = await prisma.eventExhibitor.updateMany({
      where: { eventSlug: EVENT_SLUG },
      data: {
        founded: null,
        employeeRange: null,
        firmographicsEvidence: [],
        firmographicsSource: null,
        firmographicsCheckedAt: null,
      },
    });
    console.log(`Cleared firmographics on ${cleared.count} rows for ${EVENT_SLUG}.`);
    return;
  }

  const records = new Map();
  const remember = (row, patch) => {
    const existing = records.get(row.id) ?? {
      name: row.companyName,
      website: row.websiteUrl,
      founded: null,
      employeeRange: null,
      sources: [],
      evidence: [],
      failure: null,
    };
    records.set(row.id, { ...existing, ...patch });
  };

  /* ---------------------------------------------------------------------- */
  /* Phase 1 — the company's own website                                     */
  /* ---------------------------------------------------------------------- */

  if (PHASE === 'site' || PHASE === 'all') {
    const rows = await prisma.eventExhibitor.findMany({
      where: {
        eventSlug: EVENT_SLUG,
        NOT: { websiteUrl: null },
        ...(REFETCH ? {} : { firmographicsCheckedAt: null }),
      },
      select: {
        id: true,
        companyName: true,
        websiteUrl: true,
        founded: true,
        employeeRange: true,
        firmographicsEvidence: true,
        firmographicsSource: true,
      },
      orderBy: { companyName: 'asc' },
      ...(LIMIT ? { take: LIMIT } : {}),
    });

    console.log(
      `Site pass: ${rows.length} exhibitor${rows.length === 1 ? '' : 's'} for ${EVENT_SLUG}` +
        `${APPLY ? '' : ' (dry run — pass --apply to write)'}`
    );

    let done = 0;
    await mapWithConcurrency(
      rows,
      async (row) => {
        const site = await readSite(row.websiteUrl);
        done += 1;
        if (done % 20 === 0) console.log(`  …${done}/${rows.length}`);

        // A field the site answers is written; a field it does not answer keeps
        // whatever is already stored, with its evidence. Without this, a
        // --refetch would erase a value the Wikidata pass had filled in, which
        // is a destructive way to re-read a page.
        const keepFounded = !site.founded && Boolean(row.founded);
        const keepEmployees = !site.employeeRange && Boolean(row.employeeRange);

        const evidence = [
          site.foundedEvidence
            ? evidenceLine('founded', site.foundedEvidence, site.sourceUrl)
            : keepFounded
              ? row.firmographicsEvidence.find((line) => line.startsWith('founded:'))
              : null,
          site.employeeEvidence
            ? evidenceLine('employees', site.employeeEvidence, site.sourceUrl)
            : keepEmployees
              ? row.firmographicsEvidence.find((line) => line.startsWith('employees:'))
              : null,
        ].filter(Boolean);

        const siteSource = site.founded || site.employeeRange ? `${site.kind}:${site.sourceUrl}` : null;
        // The origins the kept values came from, so the stored source keeps
        // naming every source still in play.
        const keptSources = [
          keepFounded ? row.firmographicsEvidence.find((l) => l.startsWith('founded:')) : null,
          keepEmployees ? row.firmographicsEvidence.find((l) => l.startsWith('employees:')) : null,
        ]
          .map((line) => line?.split(' | source: ')[1]?.trim())
          .filter(Boolean);
        const sources = [...new Set([siteSource, ...keptSources].filter(Boolean))];

        if (APPLY) {
          await prisma.eventExhibitor.update({
            where: { id: row.id },
            data: {
              founded: site.founded ?? (keepFounded ? row.founded : null),
              employeeRange: site.employeeRange ?? (keepEmployees ? row.employeeRange : null),
              firmographicsEvidence: evidence,
              firmographicsSource: sources.length ? sources.join(' + ') : null,
              // Stamped even when nothing was found and even when the fetch
              // failed, so a resumed run does not visit the same dead site
              // twice. --refetch is the way back.
              firmographicsCheckedAt: new Date(),
            },
          });
        }

        remember(row, {
          founded: site.founded ?? (keepFounded ? row.founded : null),
          employeeRange: site.employeeRange ?? (keepEmployees ? row.employeeRange : null),
          sources,
          evidence,
          failure: site.failure,
        });
      },
      CONCURRENCY
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Phase 2 — the description already stored on the row                     */
  /* ---------------------------------------------------------------------- */

  // Costs nothing: these descriptions were taken from the companies' own sites
  // by an earlier import, and some state a founding year the crawl missed
  // because it sits on a page the homepage does not link to. Rows we wrote
  // ourselves (descriptionSource "authored") are skipped — reading our own
  // wording back as evidence would be circular.
  if (PHASE === 'description' || PHASE === 'all') {
    const rows = await prisma.eventExhibitor.findMany({
      where: {
        eventSlug: EVENT_SLUG,
        OR: [{ founded: null }, { employeeRange: null }],
        NOT: [{ description: null }, { descriptionSource: 'authored' }],
      },
      select: {
        id: true,
        companyName: true,
        websiteUrl: true,
        description: true,
        descriptionSource: true,
        founded: true,
        employeeRange: true,
        firmographicsEvidence: true,
        firmographicsSource: true,
      },
      orderBy: { companyName: 'asc' },
      ...(LIMIT ? { take: LIMIT } : {}),
    });

    console.log(`\nDescription pass: ${rows.length} row${rows.length === 1 ? '' : 's'} with stored text`);

    let filled = 0;
    for (const row of rows) {
      // The rules read HTML; a stored description is already plain text, so it
      // is wrapped rather than given its own entry point.
      const read = extractFirmographics(`<p>${row.description}</p>`);
      const founded = row.founded ?? read.founded ?? null;
      const employeeRange = row.employeeRange ?? read.employeeRange ?? null;
      if (founded === row.founded && employeeRange === row.employeeRange) continue;

      const origin = row.descriptionSource?.trim() || row.websiteUrl || 'the stored description';
      const evidence = [...row.firmographicsEvidence];
      if (!row.founded && read.founded && read.foundedEvidence) {
        evidence.push(evidenceLine('founded', read.foundedEvidence, origin));
      }
      if (!row.employeeRange && read.employeeRange && read.employeeEvidence) {
        evidence.push(evidenceLine('employees', read.employeeEvidence, origin));
      }
      const source = row.firmographicsSource
        ? `${row.firmographicsSource} + text:${origin}`
        : `text:${origin}`;

      filled += 1;
      if (APPLY) {
        await prisma.eventExhibitor.update({
          where: { id: row.id },
          data: {
            founded,
            employeeRange,
            firmographicsEvidence: evidence,
            firmographicsSource: source,
            firmographicsCheckedAt: new Date(),
          },
        });
      }

      remember(row, { founded, employeeRange, sources: [source], evidence });
    }

    console.log(`  The stored description answered a field on ${filled} row${filled === 1 ? '' : 's'}.`);
  }

  /* ---------------------------------------------------------------------- */
  /* Phase 3 — Wikidata, for whatever the first two did not answer           */
  /* ---------------------------------------------------------------------- */

  if (PHASE === 'wikidata' || PHASE === 'all') {
    const rows = await prisma.eventExhibitor.findMany({
      where: {
        eventSlug: EVENT_SLUG,
        NOT: { websiteUrl: null },
        OR: [{ founded: null }, { employeeRange: null }],
      },
      select: {
        id: true,
        companyName: true,
        websiteUrl: true,
        founded: true,
        employeeRange: true,
        firmographicsEvidence: true,
        firmographicsSource: true,
      },
      orderBy: { companyName: 'asc' },
      ...(LIMIT ? { take: LIMIT } : {}),
    });

    console.log(
      `\nWikidata pass: ${rows.length} exhibitor${rows.length === 1 ? '' : 's'} still missing a field` +
        ' (serial, ~1 request/sec — Wikidata asks for that)'
    );

    let done = 0;
    let filled = 0;
    for (const row of rows) {
      let hit = null;
      try {
        hit = await lookupWikidata(row.companyName, row.websiteUrl);
      } catch (error) {
        console.warn(`  ${row.companyName}: ${error?.message ?? 'lookup failed'}`);
      }
      done += 1;
      if (done % 20 === 0) console.log(`  …${done}/${rows.length}`);
      if (!hit) continue;

      const founded = row.founded ?? hit.founded ?? null;
      const employeeRange = row.employeeRange ?? hit.employeeRange ?? null;
      if (founded === row.founded && employeeRange === row.employeeRange) continue;

      const origin = `wikidata:${hit.id}`;
      const evidence = [...row.firmographicsEvidence];
      if (!row.founded && hit.founded) {
        evidence.push(
          evidenceLine('founded', `inception ${hit.founded} on Wikidata (matched by ${hit.how})`, origin)
        );
      }
      if (!row.employeeRange && hit.employeeRange) {
        evidence.push(
          evidenceLine(
            'employees',
            `employee count on Wikidata (matched by ${hit.how})`,
            origin
          )
        );
      }
      const source = row.firmographicsSource
        ? `${row.firmographicsSource} + ${origin}`
        : origin;

      filled += 1;
      if (APPLY) {
        await prisma.eventExhibitor.update({
          where: { id: row.id },
          data: {
            founded,
            employeeRange,
            firmographicsEvidence: evidence,
            firmographicsSource: source,
            firmographicsCheckedAt: new Date(),
          },
        });
      }

      remember(row, { founded, employeeRange, sources: [source], evidence });
    }

    console.log(`  Wikidata filled a gap on ${filled} of ${rows.length} rows.`);
  }

  /* ---------------------------------------------------------------------- */
  /* Report                                                                  */
  /* ---------------------------------------------------------------------- */

  // What the rows actually hold now, rather than only what this run touched —
  // a --phase run would otherwise report a partial picture.
  const finalRows = await prisma.eventExhibitor.findMany({
    where: { eventSlug: EVENT_SLUG },
    select: {
      companyName: true,
      websiteUrl: true,
      founded: true,
      employeeRange: true,
      firmographicsSource: true,
      firmographicsEvidence: true,
      firmographicsCheckedAt: true,
    },
    orderBy: { companyName: 'asc' },
  });

  const checked = finalRows.filter((r) => r.firmographicsCheckedAt).length;
  const withFounded = finalRows.filter((r) => r.founded).length;
  const withEmployees = finalRows.filter((r) => r.employeeRange).length;
  const unreachable = [...records.values()].filter((r) => r.failure).length;

  console.log(
    `\n${EVENT_SLUG}: ${withFounded}/${finalRows.length} founded, ` +
      `${withEmployees}/${finalRows.length} employee range, ` +
      `${checked} checked, ${unreachable} unreachable site${unreachable === 1 ? '' : 's'} this run` +
      `${APPLY ? '' : ' (dry run — nothing written)'}`
  );

  const reportDir = join(ROOT, 'reports', 'exhibitor-firmographics');
  mkdirSync(reportDir, { recursive: true });

  const csv = [
    'company,website,founded,employeeRange,source',
    ...finalRows.map((r) =>
      [r.companyName, r.websiteUrl ?? '', r.founded ?? '', r.employeeRange ?? '', r.firmographicsSource ?? '']
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(',')
    ),
  ].join('\n');
  writeFileSync(join(reportDir, `${EVENT_SLUG}.csv`), csv);

  const summary = [
    `# Exhibitor firmographics — ${EVENT_SLUG}`,
    '',
    `- Exhibitors: ${finalRows.length}`,
    `- Checked so far: ${checked}`,
    `- Founded: ${withFounded}`,
    `- Employee range: ${withEmployees}`,
    '',
    '## Filled',
    '',
    '| Company | Founded | Employees | Evidence |',
    '| --- | --- | --- | --- |',
    ...finalRows
      .filter((r) => r.founded || r.employeeRange)
      .map(
        (r) =>
          `| ${r.companyName} | ${r.founded ?? ''} | ${r.employeeRange ?? ''} | ` +
          `${r.firmographicsEvidence.join(' / ').replace(/\|/g, '\\|').slice(0, 200)} |`
      ),
  ].join('\n');
  writeFileSync(join(reportDir, `${EVENT_SLUG}.md`), summary);

  console.log(`Report: reports/exhibitor-firmographics/${EVENT_SLUG}.md`);
}


main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
