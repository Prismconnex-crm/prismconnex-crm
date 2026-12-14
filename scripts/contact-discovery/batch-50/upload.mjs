// Upload accepted public-web contacts into the People tabs (ExhibitorContact) of the 50-event batch, then fill
// missing Company LinkedIn / company-phone fallback on every in-scope contact of those companies.
//   node upload.mjs            preview (no writes)
//   node upload.mjs --apply    write, in 20-company transactions, resumable (upload-progress.json)
//   node upload.mjs --rollback delete inserted ids (ledger) and undo the enrichment fields (only where unchanged since)
// Rules: insert-only for people (ON CONFLICT DO NOTHING on exhibitorId+source+externalId); duplicates by email /
// LinkedIn key / name key against the company's existing contacts are skipped; only EMPTY fields are filled;
// company phone fallback is tagged mobileStatus 'COMPANY' (never shown as a personal mobile); BETT SHOW and the
// duplicate Calgary listing are excluded. No Prospeo / paid API.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { client } from './db.mjs';
import { evaluate, nameKey, liPersonKey } from './accept.mjs';
const APPLY = process.argv.includes('--apply'), ROLLBACK = process.argv.includes('--rollback');
const EXCLUDE = new Set(['bett-show-london-2027-01-20', 'calgary-boat-and-outdoors-show-calgary-ab-2027-02-19-31416']);
const ev = JSON.parse(fs.readFileSync('events.json', 'utf8'));
const order = new Map(ev.map((e, i) => [e[2], i]));
const inv = JSON.parse(fs.readFileSync('inventory.json', 'utf8'));
const exById = new Map(inv.exhibitors.map((x) => [x.id, x]));
const log = (s) => { console.log(s); fs.appendFileSync('activity.log', `${new Date().toISOString()} ${s}\n`); };
const progPath = 'upload-progress.json';
const prog = fs.existsSync(progPath) ? JSON.parse(fs.readFileSync(progPath, 'utf8')) : {};
const c = await client();

if (ROLLBACK) {
  const L = fs.existsSync('ledger.jsonl') ? fs.readFileSync('ledger.jsonl', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  await c.query('BEGIN');
  let del = 0, undo = 0;
  for (const e of L) {
    if (e.op === 'insert') del += (await c.query(`DELETE FROM "ExhibitorContact" WHERE id = $1 AND source = 'public-web'`, [e.id])).rowCount;
    if (e.op === 'contact-mobile') undo += (await c.query(`UPDATE "ExhibitorContact" SET mobile = NULL, "mobileStatus" = $3 WHERE id = $1 AND mobile = $2 AND "mobileStatus" = 'COMPANY'`, [e.id, e.value, e.oldStatus ?? null])).rowCount;
    if (e.op === 'contact-companyLinkedIn') undo += (await c.query(`UPDATE "ExhibitorContact" SET "companyLinkedInUrl" = NULL WHERE id = $1 AND "companyLinkedInUrl" = $2`, [e.id, e.value])).rowCount;
    if (e.op === 'exhibitor-companyLinkedIn') undo += (await c.query(`UPDATE "EventExhibitor" SET "companyLinkedInUrl" = NULL WHERE id = $1 AND "companyLinkedInUrl" = $2`, [e.id, e.value])).rowCount;
  }
  await c.query('COMMIT');
  fs.renameSync('ledger.jsonl', `ledger.rolled-back-${Date.now()}.jsonl`); fs.renameSync(progPath, `upload-progress.rolled-back-${Date.now()}.json`);
  log(`ROLLBACK deleted ${del} inserted rows, undid ${undo} field fills`);
  await c.end(); process.exit(0);
}

// Scans (both scanner files; first record per exhibitor wins).
const scans = new Map();
for (const f of fs.readdirSync('.').filter((f) => /^scan.*\.jsonl$/.test(f)))
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); if (!scans.has(r.id)) scans.set(r.id, r); } catch {} }
// Work list: scanned exhibitors + exhibitors that already have contacts (enrichment), in supplied event order.
const existingIds = new Set(inv.contacts.map((t) => t.exhibitorId));
const work = inv.exhibitors.filter((x) => !EXCLUDE.has(x.eventSlug) && (scans.has(x.id) || existingIds.has(x.id)) && !prog[x.id])
  .sort((a, b) => order.get(a.eventSlug) - order.get(b.eventSlug));
log(`${APPLY ? 'APPLY' : 'PREVIEW'}: ${work.length} exhibitors to process (${Object.keys(prog).length} already done), ${scans.size} scans available`);

if (APPLY && !fs.existsSync('backup-done.json')) {
  const rows = (await c.query(`SELECT row_to_json(t) r FROM "ExhibitorContact" t ORDER BY id`)).rows.map((r) => r.r);
  const exRows = (await c.query(`SELECT id, "eventSlug", "companyLinkedInUrl", phone FROM "EventExhibitor" WHERE "eventSlug" = ANY($1)`, [ev.map((e) => e[2]).filter(Boolean)])).rows;
  const file = `backup-${Date.now()}.json`;
  fs.writeFileSync(file, JSON.stringify({ ExhibitorContact: rows, EventExhibitor: exRows }));
  const re = JSON.parse(fs.readFileSync(file, 'utf8'));
  const n = (await c.query(`SELECT count(*)::int n FROM "ExhibitorContact"`)).rows[0].n;
  if (re.ExhibitorContact.length !== n) throw new Error('backup verification failed');
  fs.writeFileSync('backup-done.json', JSON.stringify({ file, rows: n, exhibitors: exRows.length, at: new Date().toISOString() }));
  log(`Backup verified: ${n} ExhibitorContact rows + ${exRows.length} EventExhibitor rows -> ${file}`);
}

const ledger = (e) => APPLY && fs.appendFileSync('ledger.jsonl', JSON.stringify({ ...e, at: new Date().toISOString() }) + '\n');
const totals = { companies: 0, inserted: 0, dupSkipped: 0, mobileFilled: 0, liContactFilled: 0, liExhibitorFilled: 0, failed: 0 };
for (let i = 0; i < work.length; i += 20) {
  const batch = work.slice(i, i + 20);
  const ids = batch.map((x) => x.id);
  try {
    if (APPLY) await c.query('BEGIN');
    const live = (await c.query(`SELECT id, "exhibitorId", source, "externalId", "fullName", email, "linkedinKey", "personLinkedInUrl", mobile, "mobileStatus", "companyLinkedInUrl" FROM "ExhibitorContact" WHERE "exhibitorId" = ANY($1)`, [ids])).rows;
    const exLive = new Map((await c.query(`SELECT id, "companyLinkedInUrl", phone FROM "EventExhibitor" WHERE id = ANY($1)`, [ids])).rows.map((r) => [r.id, r]));
    const results = {};
    for (const x of batch) {
      const scan = scans.get(x.id);
      const r = scan ? evaluate(scan, { ...x, ...exLive.get(x.id) }) : { people: [], companyPhone: x.phone ? { value: x.phone, source: 'CRM company record' } : null, companyLinkedIn: x.companyLinkedInUrl ? { value: x.companyLinkedInUrl, source: 'CRM company record' } : null };
      const mine = live.filter((t) => t.exhibitorId === x.id);
      const seenEmail = new Set(mine.map((t) => (t.email || '').toLowerCase()).filter(Boolean));
      const seenLi = new Set(mine.map((t) => t.linkedinKey || liPersonKey(t.personLinkedInUrl)).filter(Boolean));
      const seenName = new Set(mine.map((t) => nameKey(t.fullName)));
      const newRows = [], dups = [];
      for (const p of r.people) {
        const li = liPersonKey(p.personLinkedInUrl);
        if ((p.email && seenEmail.has(p.email)) || (li && seenLi.has(li)) || seenName.has(nameKey(p.fullName))) { dups.push(p.fullName); continue; }
        seenName.add(nameKey(p.fullName)); if (p.email) seenEmail.add(p.email); if (li) seenLi.add(li);
        const externalId = p.email ? `email:${p.email}` : li ? `li:${li}` : `name:${nameKey(p.fullName)}`;
        newRows.push({ id: 'cpw' + crypto.randomBytes(11).toString('hex'), exhibitorId: x.id, externalId, linkedinKey: li, fullName: p.fullName, personLinkedInUrl: p.personLinkedInUrl, companyName: x.companyName, companyLinkedInUrl: r.companyLinkedIn?.value ?? null, jobTitle: p.jobTitle, email: p.email, mobile: r.companyPhone?.value ?? null, mobileStatus: r.companyPhone ? 'COMPANY' : null, country: x.country, sourceUrl: p.sourceUrl });
      }
      let insertedIds = [];
      if (newRows.length) {
        const cols = ['id', 'exhibitorId', 'source', 'externalId', 'linkedinKey', 'fullName', 'personLinkedInUrl', 'companyName', 'companyLinkedInUrl', 'jobTitle', 'email', 'mobile', 'mobileStatus', 'country', 'updatedAt'];
        const vals = [], params = [];
        for (const n of newRows) { const v = [n.id, n.exhibitorId, 'public-web', n.externalId, n.linkedinKey, n.fullName, n.personLinkedInUrl, n.companyName, n.companyLinkedInUrl, n.jobTitle, n.email, n.mobile, n.mobileStatus, n.country, new Date()]; vals.push(`(${v.map((_, k) => `$${params.length + k + 1}`).join(',')})`); params.push(...v); }
        if (APPLY) insertedIds = (await c.query(`INSERT INTO "ExhibitorContact" (${cols.map((k) => `"${k}"`).join(',')}) VALUES ${vals.join(',')} ON CONFLICT ("exhibitorId", source, "externalId") DO NOTHING RETURNING id`, params)).rows.map((q) => q.id);
        else insertedIds = newRows.map((n) => n.id);
        for (const id of insertedIds) ledger({ op: 'insert', id, exhibitorId: x.id });
      }
      // Enrichment of the company's existing contacts (empty fields only).
      let mob = 0, lic = 0, lie = 0;
      for (const t of mine) {
        if (r.companyPhone && !(t.mobile || '').trim()) { if (APPLY) { const u = await c.query(`UPDATE "ExhibitorContact" SET mobile = $2, "mobileStatus" = 'COMPANY', "updatedAt" = now() WHERE id = $1 AND coalesce(trim(mobile), '') = ''`, [t.id, r.companyPhone.value]); if (u.rowCount) ledger({ op: 'contact-mobile', id: t.id, value: r.companyPhone.value, oldStatus: t.mobileStatus }); mob += u.rowCount; } else mob++; }
        if (r.companyLinkedIn && !(t.companyLinkedInUrl || '').trim()) { if (APPLY) { const u = await c.query(`UPDATE "ExhibitorContact" SET "companyLinkedInUrl" = $2, "updatedAt" = now() WHERE id = $1 AND coalesce(trim("companyLinkedInUrl"), '') = ''`, [t.id, r.companyLinkedIn.value]); if (u.rowCount) ledger({ op: 'contact-companyLinkedIn', id: t.id, value: r.companyLinkedIn.value }); lic += u.rowCount; } else lic++; }
      }
      if (r.companyLinkedIn && !(exLive.get(x.id)?.companyLinkedInUrl || '').trim()) { if (APPLY) { const u = await c.query(`UPDATE "EventExhibitor" SET "companyLinkedInUrl" = $2 WHERE id = $1 AND coalesce(trim("companyLinkedInUrl"), '') = ''`, [x.id, r.companyLinkedIn.value]); if (u.rowCount) ledger({ op: 'exhibitor-companyLinkedIn', id: x.id, value: r.companyLinkedIn.value }); lie = u.rowCount; } else lie = 1; }
      results[x.id] = { eventSlug: x.eventSlug, companyName: x.companyName, website: x.websiteUrl, scanned: !!scan, scanError: scan && !scan.pages?.length ? scan.errors?.[0] ?? 'no pages' : null, sourcePages: scan?.pages ?? [], found: r.people.length, people: r.people, inserted: insertedIds.length, insertedIds, duplicates: dups, existingBefore: mine.length, enrichedMobile: mob, enrichedCompanyLinkedIn: lic, exhibitorLinkedInUpdated: lie, companyPhone: r.companyPhone, companyLinkedIn: r.companyLinkedIn, newContactMobileFallback: newRows.filter((n) => n.mobile && insertedIds.includes(n.id)).length };
      totals.companies++; totals.inserted += insertedIds.length; totals.dupSkipped += dups.length + (newRows.length - insertedIds.length); totals.mobileFilled += mob; totals.liContactFilled += lic; totals.liExhibitorFilled += lie;
    }
    if (APPLY) {
      // Read-back: every id we inserted is present with source public-web.
      const all = Object.values(results).flatMap((r) => r.insertedIds);
      const back = all.length ? (await c.query(`SELECT count(*)::int n FROM "ExhibitorContact" WHERE id = ANY($1) AND source = 'public-web'`, [all])).rows[0].n : 0;
      if (back !== all.length) throw new Error(`read-back ${back}/${all.length}`);
      await c.query('COMMIT');
      for (const [id, r] of Object.entries(results)) prog[id] = { ...r, uploadStatus: r.inserted ? 'Uploaded' : (r.enrichedMobile || r.enrichedCompanyLinkedIn) ? 'Enriched Existing Contacts' : 'Not Uploaded', at: new Date().toISOString() };
      fs.writeFileSync(progPath, JSON.stringify(prog));
    }
  } catch (e) {
    if (APPLY) await c.query('ROLLBACK').catch(() => {});
    totals.failed += batch.length; log(`batch ${i / 20} FAILED: ${e.message}`);
  }
  if ((i / 20) % 10 === 0) log(`batch ${i / 20 + 1}/${Math.ceil(work.length / 20)} ${JSON.stringify(totals)}`);
}
log(`${APPLY ? 'APPLY' : 'PREVIEW'} done ${JSON.stringify(totals)}`);
await c.end();
