/**
 * Resumable driver: free contact discovery (DRY RUN ONLY) for every event that has exhibitors, one event at a time,
 * each with its own progress/reports in reports/contact-discovery/events_<slug>/.
 *
 *   node scripts/contact-discovery/run-all.mjs --max-companies=200      research at most ~200 companies, then stop
 *   node scripts/contact-discovery/run-all.mjs --events=slug1,slug2     only these events
 *   node scripts/contact-discovery/run-all.mjs --status                 rebuild the overall report only, no research
 *
 * Every chunk is `run.mjs --events-file=… --out=events_<slug> --limit=<chunk>`: the existing pipeline (5-company
 * batches, robots.txt, per-site delay, progress saved after every batch, duplicate check). This driver never passes
 * --apply, --rollback or --recheck and never writes to the database; importing stays a separate, approved step.
 *
 * Earlier dry-run results in reports/contact-discovery/batch-2 and batch-3 seed an event's progress the first time
 * that event is run here, so those companies are not researched again.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const base = path.join(root, 'reports', 'contact-discovery');
const dirOf = (slug) => path.join(base, `events_${slug}`); // run.ts turns '/' in --out into '_'
const arg = (n) => process.argv.find((v) => v.startsWith(`--${n}=`))?.slice(n.length + 3);
const has = (f) => process.argv.includes(`--${f}`);
const maxCompanies = Number(arg('max-companies') ?? 200);
const chunk = Number(arg('chunk') ?? 50);
const log = (line) => {
  console.log(line);
  fs.appendFileSync(path.join(base, 'run-all.log'), `${new Date().toISOString()} ${line}\n`);
};

// Read-only inventory of the live database.
const prisma = new PrismaClient();
const inventory = await prisma.$queryRawUnsafe(
  `SELECT e."eventSlug" AS slug, count(*)::int AS total,
          count(*) FILTER (WHERE coalesce(trim(e."websiteUrl"), '') <> '')::int AS "withWebsite",
          (SELECT count(*)::int FROM "ExhibitorContact" c JOIN "EventExhibitor" x ON x.id = c."exhibitorId" WHERE x."eventSlug" = e."eventSlug") AS "peopleTabContacts",
          (SELECT count(*)::int FROM "ExhibitorContact" c JOIN "EventExhibitor" x ON x.id = c."exhibitorId" WHERE x."eventSlug" = e."eventSlug" AND coalesce(c.email, '') <> '') AS "peopleTabWithEmail"
   FROM "EventExhibitor" e GROUP BY e."eventSlug"`
);
await prisma.$disconnect();

// Order: BETT 2027, Advanced Engineering Birmingham, then most companies-with-websites first.
const PRIORITY = ['bett-show-london-2027-01-20', 'advanced-engineering-birmingham-birmingham-2026-11-04'];
const rank = (s) => (PRIORITY.includes(s.slug) ? PRIORITY.indexOf(s.slug) : PRIORITY.length);
inventory.sort((a, b) => rank(a) - rank(b) || b.withWebsite - a.withWebsite || a.slug.localeCompare(b.slug));
const only = arg('events')?.split(',');
const queue = only ? inventory.filter((e) => only.includes(e.slug)) : inventory;

/** Seed an event's fresh progress with its companies from the earlier batch runs (batch-3 wins over batch-2). */
function seed(slug, dir) {
  const statePath = path.join(dir, 'progress.json');
  if (fs.existsSync(statePath)) return 0;
  const companies = {};
  for (const b of ['batch-2', 'batch-3']) {
    const p = path.join(base, b, 'progress.json');
    if (!fs.existsSync(p)) continue;
    for (const c of Object.values(JSON.parse(fs.readFileSync(p, 'utf8')).companies)) if (c.eventSlug === slug) companies[c.exhibitorId] = c;
  }
  const n = Object.keys(companies).length;
  if (!n) return 0;
  const now = new Date().toISOString();
  fs.writeFileSync(statePath, JSON.stringify({ version: 1, mode: 'dry-run', startedAt: now, updatedAt: now, companies, lastCompleted: null, nextPending: null, errors: [] }));
  return n;
}

const summaryOf = (slug) => {
  const p = path.join(dirOf(slug), 'summary.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8'))[0] : null;
};

function runChunk(ev, limit) {
  const dir = dirOf(ev.slug);
  fs.mkdirSync(dir, { recursive: true });
  const seeded = seed(ev.slug, dir);
  if (seeded) log(`${ev.slug}: seeded ${seeded} earlier result(s) from batch-2/batch-3`);
  const file = path.join(dir, 'event.json');
  fs.writeFileSync(file, JSON.stringify([{ slug: ev.slug, name: ev.slug }]));
  const r = spawnSync(process.execPath, ['scripts/contact-discovery/run.mjs', `--events-file=${path.relative(root, file)}`, `--out=events_${ev.slug}`, `--limit=${limit}`], {
    cwd: root,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, CONTACT_DISCOVERY_ALLOW_SHARED_DB: '' },
  });
  if (r.status !== 0) throw new Error(`${ev.slug}: run.mjs exited with ${r.status}`);
}

/** The overall event-wise report, from each event's own saved summary plus live People-tab counts. */
function writeOverall() {
  const cols = ['event', 'totalExhibitors', 'withWebsite', 'withoutWebsite', 'companiesResearched', 'companiesRemaining', 'employeesDiscovered', 'verifiedIndividualEmails', 'unverifiedIndividualEmails', 'sharedInboxes', 'employeesWithoutEmail', 'duplicatesSkipped', 'eligibleForImport', 'approvedForImport', 'importedSuccessfully', 'peopleTabContactsLive', 'peopleTabWithEmailLive'];
  const rows = inventory.map((ev) => {
    const s = summaryOf(ev.slug);
    const contacts = (() => {
      const p = path.join(dirOf(ev.slug), 'progress.json');
      if (!fs.existsSync(p)) return [];
      return Object.values(JSON.parse(fs.readFileSync(p, 'utf8')).companies).flatMap((c) => c.contacts ?? []);
    })();
    // Verified = published next to the person's name on the company's own site (export-service's verificationStatus).
    const verified = contacts.filter((c) => c.email && c.emailSourceUrl).length;
    const withEmail = contacts.filter((c) => c.email).length;
    return {
      event: ev.slug,
      totalExhibitors: ev.total,
      withWebsite: ev.withWebsite,
      withoutWebsite: ev.total - ev.withWebsite,
      companiesResearched: s ? s.researched + s.previouslyProcessed : 0,
      companiesRemaining: s ? s.remaining : ev.withWebsite,
      employeesDiscovered: s?.employeesDiscovered ?? 0,
      verifiedIndividualEmails: verified,
      unverifiedIndividualEmails: withEmail - verified,
      sharedInboxes: s?.generalEmails ?? 0,
      employeesWithoutEmail: contacts.length - withEmail,
      duplicatesSkipped: s?.duplicates ?? 0,
      eligibleForImport: s?.eligibleNotImported ?? 0,
      approvedForImport: 0,
      importedSuccessfully: s?.imported ?? 0,
      peopleTabContactsLive: ev.peopleTabContacts,
      peopleTabWithEmailLive: ev.peopleTabWithEmail,
    };
  });
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? '')).join(','))].join('\n');
  fs.writeFileSync(path.join(base, 'overall-progress.csv'), csv);
  return rows;
}

if (has('status')) {
  const rows = writeOverall();
  const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  log(`Status: ${rows.length} events, ${sum('totalExhibitors')} exhibitors, ${sum('withWebsite')} with website, researched ${sum('companiesResearched')}, employees ${sum('employeesDiscovered')}, with email ${sum('verifiedIndividualEmails') + sum('unverifiedIndividualEmails')}`);
  process.exit(0);
}

let budget = maxCompanies;
for (const ev of queue) {
  if (budget <= 0) break;
  const s = summaryOf(ev.slug);
  if (s && s.remaining === 0) continue; // event fully processed earlier
  // An event with no websites still gets one pass so every exhibitor is recorded as skipped with its reason.
  while (budget > 0) {
    const before = summaryOf(ev.slug)?.remaining;
    const limit = Math.min(chunk, budget);
    runChunk(ev, limit);
    const after = summaryOf(ev.slug)?.remaining ?? 0;
    budget -= before === undefined ? limit : Math.max(before - after, 1);
    log(`${ev.slug}: ${after} remaining (budget left ${Math.max(budget, 0)})`);
    if (after === 0) break;
  }
  writeOverall();
}
writeOverall();
log('Driver stopped (budget used or queue done). Re-run to resume.');
