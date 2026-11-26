/**
 * Official-website enrichment for imported exhibitors — any event, current or future.
 *
 * Finds EventExhibitor rows with no website, reads each one's own profile on the event's official directory
 * (sourceDetailUrl), takes the website published there, checks the site answers and carries the company's
 * name, and writes a proposal. Rules live in lib/exhibitors/website-enrichment.ts (tested).
 *
 * Read-only by default: the database is only read, and results go to reports/exhibitor-websites/<event>/.
 * Writing needs a separate --apply run on a proposal someone has reviewed; it fills only rows whose website
 * is still empty and only with "verified" entries, so an existing website is never overwritten.
 *
 * Politeness: one request at a time per directory host, spaced by its robots.txt Crawl-delay (see
 * DIRECTORY_HOST_RULES); hosts behind a bot challenge are not fetched at all. Every fetch is logged to JSONL
 * first, so a killed run resumes where it stopped.
 *
 * Runs like the other exhibitor scripts (run.mjs, sync-crm.mjs): the app's own .env resolution through
 * @next/env, so Prisma reaches the same database the app does, and the TypeScript rules bundled with the
 * esbuild that ships with vitest, so the script and the test suite share one copy of them.
 *
 * Usage:
 *   npm run exhibitors:enrich-websites                                           # every event with gaps
 *   npm run exhibitors:enrich-websites -- --event <slug> [--event <slug>] [--limit N]
 *   npm run exhibitors:enrich-websites -- --report-only                          # rebuild reports from logs
 *   npm run exhibitors:enrich-websites -- --apply <path/to/proposal.jsonl>       # the only mode that writes
 */
import { build } from 'esbuild';
import nextEnv from '@next/env';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The app's own .env resolution (.env, .env.local, …), so Prisma reaches the same database the app does.
nextEnv.loadEnvConfig(ROOT);
const OUT_ROOT = join(ROOT, 'reports', 'exhibitor-websites');
const USER_AGENT = process.env.FETCH_USER_AGENT ?? 'PrismconnexCRM/1.0 (exhibitor website lookup)';
const PROFILE_TIMEOUT_MS = 25_000;
const SITE_TIMEOUT_MS = 15_000;
const SITE_CONCURRENCY = 4;
const MAX_BODY = 400_000;

const args = process.argv.slice(2);
const valuesOf = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
const EVENTS = valuesOf('--event');
const LIMIT = Number(valuesOf('--limit')[0] ?? 0) || Infinity;
const APPLY = valuesOf('--apply')[0] ?? null;
const REPORT_ONLY = args.includes('--report-only');

// The rules (lib/exhibitors/website-enrichment.ts, tested) bundled the way run.mjs bundles discovery, so the
// script and the test suite share one copy of them.
const RULES_BUNDLE = join(ROOT, '.next', 'cache', 'exhibitor-batch', 'website-enrichment.mjs');
await build({
  entryPoints: [join(ROOT, 'lib', 'exhibitors', 'website-enrichment.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: RULES_BUNDLE,
  tsconfig: join(ROOT, 'tsconfig.json'),
  logLevel: 'warning',
});
const rules = await import(pathToFileURL(RULES_BUNDLE).href);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJsonl = (file) =>
  existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    : [];
const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function fetchText(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en,de;q=0.8' },
    });
    const reader = res.body?.getReader();
    let received = 0;
    const chunks = [];
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (received > MAX_BODY) {
        await reader.cancel();
        break;
      }
    }
    return { status: res.status, finalUrl: res.url, body: Buffer.concat(chunks).toString('utf8') };
  } finally {
    clearTimeout(timer);
  }
}

// --------------------------------------------------------------------------------------------- database

async function withPrisma(fn) {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    return await fn(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

/** Every exhibitor of the chosen events, read-only. */
async function loadRows() {
  return withPrisma(async (prisma) => {
    const slugs = EVENTS.length
      ? EVENTS
      : (await prisma.eventExhibitor.groupBy({ by: ['eventSlug'], where: { OR: [{ websiteUrl: null }, { websiteUrl: '' }] } })).map((g) => g.eventSlug);
    return prisma.eventExhibitor.findMany({
      where: { eventSlug: { in: slugs } },
      select: { id: true, eventSlug: true, companyName: true, websiteUrl: true, standNumber: true, country: true, sourceDetailUrl: true, sourceDirectoryUrl: true },
      orderBy: [{ eventSlug: 'asc' }, { companyName: 'asc' }],
    });
  });
}

// --------------------------------------------------------------------------------------------- phases

/** Phase 2: read each missing row's official profile, one host at a time at its crawl delay. */
async function readProfiles(slug, missing, logFile) {
  const done = new Set(readJsonl(logFile).map((e) => e.id));
  const todo = missing.filter((r) => !done.has(r.id)).slice(0, LIMIT);
  const byHost = new Map();
  for (const row of todo) {
    const url = rules.profileFetchUrl(row.sourceDetailUrl);
    const host = url ? new URL(url).hostname : '(none)';
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push({ row, url });
  }
  await Promise.all(
    Array.from(byHost.entries()).map(async ([host, items]) => {
      const rule = rules.directoryHostRule(items[0].url ?? '');
      const delay = rule?.crawlDelayMs ?? rules.DEFAULT_CRAWL_DELAY_MS;
      if (rule?.blockedReason || host === '(none)') {
        for (const { row, url } of items) {
          appendFileSync(logFile, JSON.stringify({ id: row.id, profileUrl: url, profileRead: false, error: rule?.blockedReason ?? 'no safe profile URL', candidate: null }) + '\n');
        }
        console.log(`[${slug}] ${host}: ${items.length} profiles not fetched — ${rule?.blockedReason ?? 'no profile URL'}`);
        return;
      }
      console.log(`[${slug}] ${host}: reading ${items.length} profiles, ${delay / 1000}s apart (~${Math.ceil((items.length * delay) / 60000)} min)`);
      let n = 0;
      for (const { row, url } of items) {
        let entry;
        try {
          const page = await fetchText(url, PROFILE_TIMEOUT_MS);
          const ok = page.status >= 200 && page.status < 300 && page.body.length > 500;
          const found = ok ? rules.extractProfileWebsite(page.body, row.sourceDirectoryUrl) : null;
          entry = { id: row.id, profileUrl: url, profileRead: ok, status: page.status, error: ok ? null : `HTTP ${page.status}`, candidate: found?.url ?? null, extractor: found?.extractor ?? null };
        } catch (err) {
          entry = { id: row.id, profileUrl: url, profileRead: false, error: String(err?.message ?? err), candidate: null };
        }
        appendFileSync(logFile, JSON.stringify(entry) + '\n');
        if (++n % 25 === 0) console.log(`[${slug}] ${host}: ${n}/${items.length}`);
        if (n < items.length) await sleep(delay);
      }
    })
  );
}

/** Phase 3: does each candidate site answer, and what does its homepage call itself. */
async function checkSites(candidates, sitesFile) {
  const known = new Map(readJsonl(sitesFile).map((s) => [s.url, s]));
  const todo = Array.from(new Set(candidates)).filter((u) => !known.has(u));
  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const url = todo[next++];
      let check;
      try {
        const page = await fetchText(url, SITE_TIMEOUT_MS);
        // 401/403/429 from bot protection still prove the site exists, but the title is then unavailable.
        const reachable = page.status < 400 || [401, 403, 429].includes(page.status);
        check = { url, reachable, status: page.status, finalUrl: page.finalUrl, title: page.status < 400 ? rules.extractHomepageTitle(page.body) : null };
      } catch (err) {
        check = { url, reachable: false, status: null, finalUrl: null, title: null, error: String(err?.message ?? err) };
      }
      appendFileSync(sitesFile, JSON.stringify(check) + '\n');
      known.set(url, check);
    }
  }
  if (todo.length) console.log(`checking ${todo.length} candidate sites`);
  await Promise.all(Array.from({ length: SITE_CONCURRENCY }, worker));
  return known;
}

/** Phase 4: verdicts, proposal and per-event report. */
function buildEventReport(slug, rows, profiles, sites, dir) {
  const missing = rows.filter((r) => !rules.safeHttpUrl(r.websiteUrl));
  const existing = rows.length - missing.length;
  const byHost = new Map();
  for (const row of missing) {
    const c = profiles.get(row.id)?.candidate;
    if (!c) continue;
    const host = new URL(c).hostname.replace(/^www\./, '');
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(row.companyName);
  }
  const proposal = missing.map((row) => {
    const p = profiles.get(row.id);
    const candidate = p?.candidate ?? null;
    const host = candidate ? new URL(candidate).hostname.replace(/^www\./, '') : null;
    const sharedWith = host ? byHost.get(host).filter((n) => n !== row.companyName) : [];
    const site = candidate ? sites.get(candidate) ?? null : null;
    const { verdict, reason } = p
      ? rules.judgeWebsite({ companyName: row.companyName, candidate, profileRead: !!p.profileRead, site, sharedWith })
      : { verdict: 'pending', reason: 'profile not read yet (run again to resume)' };
    return {
      id: row.id,
      eventSlug: slug,
      companyName: row.companyName,
      stand: row.standNumber,
      proposedWebsite: verdict === 'verified' ? candidate : null,
      candidate,
      verdict,
      reason,
      source: p?.profileUrl ?? row.sourceDetailUrl,
      extractor: p?.extractor ?? null,
      siteStatus: site?.status ?? null,
      siteTitle: site?.title ?? null,
    };
  });
  const count = (v) => proposal.filter((p) => p.verdict === v).length;
  const summary = {
    eventSlug: slug,
    total: rows.length,
    existingVerified: existing,
    missing: missing.length,
    newlyVerified: count('verified'),
    needsReview: count('review'),
    nonePublished: count('none-published'),
    profileUnavailable: count('profile-unavailable'),
    pending: count('pending'),
  };
  writeFileSync(join(dir, 'proposal.jsonl'), proposal.map((p) => JSON.stringify(p)).join('\n') + (proposal.length ? '\n' : ''));
  const cols = ['eventSlug', 'companyName', 'stand', 'verdict', 'proposedWebsite', 'candidate', 'reason', 'siteStatus', 'siteTitle', 'source', 'id'];
  writeFileSync(join(dir, 'proposal.csv'), '\uFEFF' + [cols.join(','), ...proposal.map((p) => cols.map((c) => csvCell(p[c])).join(','))].join('\n') + '\n');
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return { summary, proposal };
}

function writeOverallReport(results) {
  const lines = [
    '# Exhibitor website enrichment — proposal',
    '',
    `Generated ${new Date().toISOString()} by scripts/exhibitors/enrich-websites.mjs. Nothing has been written to the database.`,
    '',
    '| Event | Total | Existing websites | Missing | Newly verified | Needs review | None published | Profile unavailable |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...results.map(({ summary: s }) => `| ${s.eventSlug} | ${s.total} | ${s.existingVerified} | ${s.missing} | ${s.newlyVerified} | ${s.needsReview} | ${s.nonePublished} | ${s.profileUnavailable}${s.pending ? ` (+${s.pending} pending)` : ''} |`),
    '',
    'Verdicts: **verified** — website published on the official directory profile, site answers, domain or homepage names the company (proposed for saving).',
    '**review** — published on the profile but a check failed (name, reachability, shared with another exhibitor); not proposed.',
    '**none published** / **profile unavailable** — unverifiable; left blank.',
    '',
    'Per event: `<event>/proposal.csv` (open in Excel) and `<event>/proposal.jsonl` (input to `--apply`).',
    '',
  ];
  for (const { summary: s, proposal } of results) {
    const review = proposal.filter((p) => p.verdict === 'review').slice(0, 25);
    if (!review.length) continue;
    lines.push(`## ${s.eventSlug} — needs review (first ${review.length})`, '', '| Company | Candidate | Reason |', '|---|---|---|');
    for (const p of review) lines.push(`| ${p.companyName} | ${p.candidate ?? ''} | ${p.reason} |`);
    lines.push('');
  }
  writeFileSync(join(OUT_ROOT, 'summary.md'), lines.join('\n'));
}

// --------------------------------------------------------------------------------------------- apply

async function apply(file) {
  const entries = readJsonl(file).filter((e) => e.verdict === 'verified' && rules.safeHttpUrl(e.proposedWebsite));
  console.log(`${entries.length} verified websites in ${file}`);
  let written = 0;
  await withPrisma(async (prisma) => {
    for (const e of entries) {
      // Only rows still without a website: an existing value is never overwritten.
      const r = await prisma.eventExhibitor.updateMany({
        where: { id: e.id, eventSlug: e.eventSlug, OR: [{ websiteUrl: null }, { websiteUrl: '' }] },
        data: { websiteUrl: e.proposedWebsite },
      });
      written += r.count;
    }
  });
  console.log(`wrote ${written} websites (${entries.length - written} skipped: row already had a website or no longer exists)`);
}

// --------------------------------------------------------------------------------------------- main

if (APPLY) {
  await apply(APPLY);
} else {
  mkdirSync(OUT_ROOT, { recursive: true });
  const rows = await loadRows();
  const bySlug = new Map();
  for (const r of rows) {
    if (!bySlug.has(r.eventSlug)) bySlug.set(r.eventSlug, []);
    bySlug.get(r.eventSlug).push(r);
  }
  const results = [];
  for (const [slug, eventRows] of bySlug) {
    const dir = join(OUT_ROOT, slug);
    mkdirSync(dir, { recursive: true });
    const logFile = join(dir, 'profiles.jsonl');
    const sitesFile = join(dir, 'sites.jsonl');
    const missing = eventRows.filter((r) => !rules.safeHttpUrl(r.websiteUrl));
    if (!REPORT_ONLY) await readProfiles(slug, missing, logFile);
    const profiles = new Map(readJsonl(logFile).map((e) => [e.id, e]));
    const candidates = Array.from(profiles.values()).map((p) => p.candidate).filter(Boolean);
    const sites = REPORT_ONLY ? new Map(readJsonl(sitesFile).map((s) => [s.url, s])) : await checkSites(candidates, sitesFile);
    const result = buildEventReport(slug, eventRows, profiles, sites, dir);
    console.log(result.summary);
    results.push(result);
  }
  writeOverallReport(results);
  console.log(`report: ${join(OUT_ROOT, 'summary.md')}`);
}
