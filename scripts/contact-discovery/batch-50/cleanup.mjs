// Re-checks THIS RUN's inserted rows (ledger ids only) against the tightened rules and deletes the ones that fail.
//   node cleanup.mjs [--apply]
import fs from 'node:fs'; import { client } from './db.mjs'; import { cleanName, cleanTitle, foreignOrgTail } from './accept.mjs';
const APPLY = process.argv.includes('--apply');
const ids = fs.readFileSync('ledger.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((l) => l.op === 'insert').map((l) => l.id);
const c = await client();
const rows = (await c.query(`SELECT x.id, x."fullName", x."jobTitle", e."companyName", e."websiteUrl" FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id = x."exhibitorId" WHERE x.id = ANY($1) AND x.source = 'public-web'`, [ids])).rows;
const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const bad = rows.filter((r) => !cleanName(r.fullName.replace(/^Prof\. /, ''), r.companyName) || !cleanTitle(r.jobTitle) || foreignOrgTail(r.jobTitle, r.companyName, host(r.websiteUrl)));
for (const r of bad.slice(0, 60)) console.log('REMOVE', r.companyName.slice(0, 22), '|', r.fullName, '|', r.jobTitle.slice(0, 60));
console.log('remove', bad.length, 'of', rows.length);
if (APPLY && bad.length) {
  await c.query('BEGIN');
  const n = (await c.query(`DELETE FROM "ExhibitorContact" WHERE id = ANY($1) AND source = 'public-web'`, [bad.map((r) => r.id)])).rowCount;
  await c.query('COMMIT');
  const at = new Date().toISOString(); for (const r of bad) fs.appendFileSync('ledger.jsonl', JSON.stringify({ op: 'removed-by-cleanup', id: r.id, fullName: r.fullName, jobTitle: r.jobTitle, at }) + '\n');
  fs.appendFileSync('activity.log', `${at} cleanup: deleted ${n} of this run's own inserted rows that failed the tightened rules\n`);
  console.log('deleted', n);
}
await c.end();
