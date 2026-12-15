// Completion pass for contacts inserted by this batch (ledger ids) — fill EMPTY fields only:
//  - mobile: the company's official number printed (as text, labelled Tel/Phone/Telefon/…) on its own website's
//    contact / imprint / about pages, tagged mobileStatus 'COMPANY'.
//  - companyLinkedInUrl (contacts + company record): pages verified by li-verify.mjs (page lists the own website).
//   node complete.mjs           preview
//   node complete.mjs --apply   write (one transaction), ledger entries so upload.mjs --rollback undoes them too
import fs from 'node:fs'; import { client } from './db.mjs'; import { normPhone } from './accept.mjs';
const APPLY = process.argv.includes('--apply');
const log = (s) => { console.log(s); fs.appendFileSync('activity.log', `${new Date().toISOString()} ${s}\n`); };
const scans = new Map(); for (const f of fs.readdirSync('.').filter((f) => /^scan.*\.jsonl$/.test(f))) for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); if (!scans.has(r.id)) scans.set(r.id, r); } catch {} }
const liv = fs.existsSync('li-verify.json') ? JSON.parse(fs.readFileSync('li-verify.json', 'utf8')) : {};
const LABEL = /^(?:.*?\b)?(?:Tel(?:efon|éfono|efono|ephone)?|Phone|Téléphone|Tél|Fon|Ph|T|Call us|Ring|Telefone|Tlf|Puh|Hotline|Zentrale)\b\.?\s*[:.]?\s*((?:\+|00|\(?0)[\d\s()./\-–]{6,22}\d)/i;
function printedPhone(scan) {
  const counts = new Map();
  for (const b of scan?.blocks || []) {
    const contactish = /(contact|kontakt|impressum|imprint|about|ueber|contatti|contacto|contato|over-ons|iletisim|legal|mentions)/i.test(b.url);
    for (const l of b.lines) {
      if (/\b(fax|telefax)\b/i.test(l) && !/\b(tel|phone|telefon)\b/i.test(l.split(/fax/i)[0])) continue;
      const m = l.match(LABEL); if (!m) continue;
      const n = normPhone(m[1].replace(/–/g, '-')); if (!n) continue;
      counts.set(n, (counts.get(n) ?? 0) + (contactish ? 2 : 1));
    }
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}
const c = await client();
const ledgerRows = fs.readFileSync('ledger.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const ids = ledgerRows.filter((l) => l.op === 'insert').map((l) => l.id);
const rows = (await c.query(`SELECT x.id, x."exhibitorId", x.mobile, x."mobileStatus", x."companyLinkedInUrl", e."companyLinkedInUrl" ex_cli FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id = x."exhibitorId" WHERE x.id = ANY($1)`, [ids])).rows;
const plan = { mobile: [], cli: [], exCli: new Map() };
const phoneBy = new Map();
for (const r of rows) {
  if (!(r.mobile || '').trim()) { if (!phoneBy.has(r.exhibitorId)) phoneBy.set(r.exhibitorId, printedPhone(scans.get(r.exhibitorId))); const p = phoneBy.get(r.exhibitorId); if (p) plan.mobile.push({ id: r.id, value: p, oldStatus: r.mobileStatus }); }
  const v = liv[r.exhibitorId]?.url;
  if (v && !(r.companyLinkedInUrl || '').trim()) plan.cli.push({ id: r.id, value: v });
  if (v && !(r.ex_cli || '').trim()) plan.exCli.set(r.exhibitorId, v);
}
log(`complete ${APPLY ? 'APPLY' : 'PREVIEW'}: mobile fallback ${plan.mobile.length} contacts (${[...phoneBy.values()].filter(Boolean).length} companies with a printed number), company LinkedIn ${plan.cli.length} contacts / ${plan.exCli.size} company records`);
if (APPLY) {
  const L = [];
  await c.query('BEGIN');
  try {
    for (const m of plan.mobile) { const u = await c.query(`UPDATE "ExhibitorContact" SET mobile = $2, "mobileStatus" = 'COMPANY', "updatedAt" = now() WHERE id = $1 AND coalesce(trim(mobile), '') = ''`, [m.id, m.value]); if (u.rowCount) L.push({ op: 'contact-mobile', id: m.id, value: m.value, oldStatus: m.oldStatus }); }
    for (const m of plan.cli) { const u = await c.query(`UPDATE "ExhibitorContact" SET "companyLinkedInUrl" = $2, "updatedAt" = now() WHERE id = $1 AND coalesce(trim("companyLinkedInUrl"), '') = ''`, [m.id, m.value]); if (u.rowCount) L.push({ op: 'contact-companyLinkedIn', id: m.id, value: m.value }); }
    for (const [id, v] of plan.exCli) { const u = await c.query(`UPDATE "EventExhibitor" SET "companyLinkedInUrl" = $2 WHERE id = $1 AND coalesce(trim("companyLinkedInUrl"), '') = ''`, [id, v]); if (u.rowCount) L.push({ op: 'exhibitor-companyLinkedIn', id, value: v }); }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; }
  const at = new Date().toISOString(); for (const l of L) fs.appendFileSync('ledger.jsonl', JSON.stringify({ ...l, at, pass: 'complete' }) + '\n');
  log(`complete APPLY written: ${L.filter((l) => l.op === 'contact-mobile').length} mobiles, ${L.filter((l) => l.op === 'contact-companyLinkedIn').length} contact company-LinkedIn, ${L.filter((l) => l.op === 'exhibitor-companyLinkedIn').length} company records`);
}
await c.end();
