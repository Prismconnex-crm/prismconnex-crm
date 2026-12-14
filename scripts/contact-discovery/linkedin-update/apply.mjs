// Write the verified LinkedIn URLs for TECHNOBUILD / AAOS People tabs.
//   node reports/linkedin-update/apply.mjs            preview (no writes)
//   node reports/linkedin-update/apply.mjs --apply    backup → write → read-back
//   node reports/linkedin-update/apply.mjs --rollback restore every field this script changed (from the ledger)
// Touches ONLY: EventExhibitor.companyLinkedInUrl (exhibitors of the two events that have People) and
// ExhibitorContact.companyLinkedInUrl / personLinkedInUrl / linkedinKey (rows under those exhibitors).
// Person URLs are only written where the row has none. Names, emails, phones, titles are never touched.
// Each UPDATE is guarded by the old value, so a row someone else changed meanwhile is skipped, not overwritten.
import fs from 'node:fs';
import pg from 'pg';
const DIR = 'reports/linkedin-update';
const SLUGS = ['100-technobuild-yekaterinburg-2026-09-29', 'aaos-annual-meeting-las-vegas-nv-2027-03-03'];
const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')]; }));
const db = new pg.Client({ connectionString: env.DIRECT_URL || env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const has = (f) => process.argv.includes(`--${f}`);
const ledgerPath = `${DIR}/apply-ledger.jsonl`;
const co = JSON.parse(fs.readFileSync(`${DIR}/company-verify.json`, 'utf8'));
const ppl = JSON.parse(fs.readFileSync(`${DIR}/people-search.json`, 'utf8'));
const decisions = fs.existsSync(`${DIR}/company-decisions.json`) ? JSON.parse(fs.readFileSync(`${DIR}/company-decisions.json`, 'utf8')) : {};
const liKey = (u) => { if (!u) return null; let d = u.trim(); try { d = decodeURIComponent(d); } catch {} return d.toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] ?? null; };

await db.connect();
if (has('rollback')) {
  const rows = fs.readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).reverse();
  let n = 0;
  await db.query('BEGIN');
  for (const r of rows) {
    const extra = r.table === 'ExhibitorContact' ? ', "updatedAt" = now()' : '';
    const res = await db.query(`UPDATE "${r.table}" SET "${r.field}" = $1${extra} WHERE id = $2 AND "${r.field}" IS NOT DISTINCT FROM $3`, [r.old, r.id, r.new]);
    n += res.rowCount;
  }
  await db.query('COMMIT');
  console.log(`Rolled back ${n}/${rows.length} field changes.`);
  fs.renameSync(ledgerPath, ledgerPath.replace('.jsonl', `.rolled-back-${Date.now()}.jsonl`));
  await db.end();
  process.exit(0);
}

const ex = (await db.query(`SELECT id, "eventSlug", "companyName", "companyLinkedInUrl" FROM "EventExhibitor" WHERE "eventSlug" = ANY($1)`, [SLUGS])).rows;
const ct = (await db.query(`SELECT c.* FROM "ExhibitorContact" c JOIN "EventExhibitor" e ON e.id = c."exhibitorId" WHERE e."eventSlug" = ANY($1)`, [SLUGS])).rows;
const withPeople = new Set(ct.map((c) => c.exhibitorId));
const plan = [];
for (const e of ex) {
  if (!withPeople.has(e.id)) continue;
  const v = co[e.id];
  if (!v) throw new Error(`No company verification for ${e.companyName}`);
  // decisions[id] = { url | null, reason } overrides the automatic result (manual review of edge cases).
  const target = e.id in decisions ? decisions[e.id].url : v.verified ?? e.companyLinkedInUrl ?? null;
  if (target !== e.companyLinkedInUrl) plan.push({ table: 'EventExhibitor', id: e.id, field: 'companyLinkedInUrl', old: e.companyLinkedInUrl, new: target, who: e.companyName });
  for (const c of ct.filter((c) => c.exhibitorId === e.id)) {
    if (target !== c.companyLinkedInUrl) plan.push({ table: 'ExhibitorContact', id: c.id, field: 'companyLinkedInUrl', old: c.companyLinkedInUrl, new: target, who: `${c.fullName} @ ${e.companyName}` });
    const p = ppl[c.id];
    if (p?.status === 'verified' && !c.personLinkedInUrl) {
      plan.push({ table: 'ExhibitorContact', id: c.id, field: 'personLinkedInUrl', old: null, new: p.verified, who: `${c.fullName} @ ${e.companyName}` });
      if (!c.linkedinKey) plan.push({ table: 'ExhibitorContact', id: c.id, field: 'linkedinKey', old: null, new: liKey(p.verified), who: c.fullName });
    }
  }
}
const summary = plan.reduce((a, p) => ((a[`${p.table}.${p.field}`] = (a[`${p.table}.${p.field}`] ?? 0) + 1), a), {});
console.log(has('apply') ? 'APPLY' : 'PREVIEW', JSON.stringify(summary));
fs.writeFileSync(`${DIR}/apply-plan.json`, JSON.stringify(plan, null, 1));
if (!has('apply')) { await db.end(); process.exit(0); }

// Backup of every row in scope, re-read and counted before any write.
const bk = `${DIR}/backup-${Date.now()}.json`;
fs.writeFileSync(bk, JSON.stringify({ EventExhibitor: (await db.query(`SELECT * FROM "EventExhibitor" WHERE "eventSlug" = ANY($1)`, [SLUGS])).rows, ExhibitorContact: ct }));
const re = JSON.parse(fs.readFileSync(bk, 'utf8'));
if (re.ExhibitorContact.length !== ct.length || re.EventExhibitor.length !== ex.length) throw new Error('Backup mismatch — nothing written.');
console.log(`Backup verified → ${bk}`);

let done = 0, skipped = 0;
await db.query('BEGIN');
try {
  for (const p of plan) {
    const extra = p.table === 'ExhibitorContact' ? ', "updatedAt" = now()' : '';
    const res = await db.query(`UPDATE "${p.table}" SET "${p.field}" = $1${extra} WHERE id = $2 AND "${p.field}" IS NOT DISTINCT FROM $3`, [p.new, p.id, p.old]);
    if (res.rowCount === 1) { done++; fs.appendFileSync(ledgerPath, JSON.stringify(p) + '\n'); } else skipped++;
  }
  await db.query('COMMIT');
} catch (e) { await db.query('ROLLBACK'); fs.rmSync(ledgerPath, { force: true }); throw e; }
// Read-back.
const after = (await db.query(`SELECT c.id, c."personLinkedInUrl", c."companyLinkedInUrl", c."fullName", c.email, c.mobile, c."jobTitle" FROM "ExhibitorContact" c JOIN "EventExhibitor" e ON e.id = c."exhibitorId" WHERE e."eventSlug" = ANY($1)`, [SLUGS])).rows;
const byId = Object.fromEntries(after.map((r) => [r.id, r]));
const mismatched = plan.filter((p) => p.table === 'ExhibitorContact' && p.field !== 'linkedinKey' && byId[p.id][p.field] !== p.new).length;
const untouched = ct.filter((c) => { const a = byId[c.id]; return !a || a.fullName !== c.fullName || a.email !== c.email || a.mobile !== c.mobile || a.jobTitle !== c.jobTitle; }).length;
console.log(JSON.stringify({ applied: done, skippedChangedMeanwhile: skipped, readBackMismatches: mismatched, rowsCountBefore: ct.length, rowsCountAfter: after.length, protectedFieldsChanged: untouched }));
await db.end();
