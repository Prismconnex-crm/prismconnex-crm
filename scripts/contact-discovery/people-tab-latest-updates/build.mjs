// READ-ONLY. Company-wise list of People tabs updated: latest 51-event batch (ledger + DB) and earlier work
// (DB rows + repo contact files), with timestamps from the database. Writes xlsx/csv/md in this folder.
import fs from 'node:fs';
import zlib from 'node:zlib';
import pg from 'pg';
const OUT = 'reports/people-tab/latest-company-updates/';
const B50 = 'reports/contact-discovery/batch-50/';
const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')]; }));
const c = new pg.Client({ connectionString: env.DIRECT_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
await c.query('SET TRANSACTION READ ONLY').catch(() => {});
await c.query('BEGIN READ ONLY');
const q = async (s, p) => (await c.query(s, p)).rows;

// ---------- sources ----------
const A = JSON.parse(fs.readFileSync('reports/people-tab/audit/audit.json', 'utf8')); // People tabs rebuilt via app code
const events50 = JSON.parse(fs.readFileSync(B50 + 'events.json', 'utf8'));
const ledger = fs.readFileSync(B50 + 'ledger.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const removed = new Set(ledger.filter((l) => l.op === 'removed-by-cleanup').map((l) => l.id));
const batchIds = ledger.filter((l) => l.op === 'insert' && !removed.has(l.id)).map((l) => l.id);
const batchSet = new Set(batchIds);
const exLiAdded = new Set(ledger.filter((l) => l.op === 'exhibitor-companyLinkedIn').map((l) => l.id));
const backup = JSON.parse(fs.readFileSync(B50 + JSON.parse(fs.readFileSync(B50 + 'backup-done.json', 'utf8')).file, 'utf8'));
const preBatchDb = new Map(); for (const r of backup.ExhibitorContact) preBatchDb.set(r.exhibitorId, (preBatchDb.get(r.exhibitorId) ?? 0) + 1);
const preBatchCli = new Map(backup.EventExhibitor.map((r) => [r.id, r.companyLinkedInUrl]));
const fileDates = JSON.parse(fs.readFileSync('reports/people-tab/audit/file-dates.json', 'utf8'));
const catalogName = Object.fromEntries(A.events.map((e) => [e.slug, e.name]));
const supplied50 = Object.fromEntries(events50.filter((e) => e[2]).map((e) => [e[2], `#${e[0]} ${e[1]}`]));

// ---------- database (read-only) ----------
const TS = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;
const rows = await q(`SELECT x.id, x."exhibitorId", x.source, x."fullName", x.email, x."personLinkedInUrl", x."companyLinkedInUrl", x.mobile, x."mobileStatus",
  to_char(x."createdAt", ${TS}) created, to_char(x."updatedAt", ${TS}) updated, e."eventSlug", e."companyName", e."websiteUrl", e."companyLinkedInUrl" ex_cli
  FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id = x."exhibitorId"`);
const removedStillPresent = (await q(`SELECT count(*)::int n FROM "ExhibitorContact" WHERE id = ANY($1)`, [[...removed]]))[0].n;
const companyContactRows = (await q(`SELECT count(*)::int n FROM "CompanyContact"`))[0].n;
await c.query('COMMIT'); await c.end();

const domainOf = (u) => { if (!u) return null; try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; } };
const norm = (s) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\b(gmbh|ag|ltd|limited|inc|llc|srl|spa|sas|sa|bv|nv|co|kg|plc|corp|corporation|company|llp|pty|pvt|fzco|fze|ab|oy|as)\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const companyKey = (domain, name) => domain ? `domain:${domain}` : `name:${norm(name)}`;
const evName = (slug) => supplied50[slug] ?? catalogName[slug] ?? slug;
const ist = (z) => z ? new Date(new Date(z).getTime() + 5.5 * 3600e3).toISOString().replace('T', ' ').slice(0, 16) + ' IST' : '';
const tabBy = new Map(A.companies.map((k) => [k.exhibitorId, k]));
const byEx = new Map(); for (const r of rows) { if (!byEx.has(r.exhibitorId)) byEx.set(r.exhibitorId, []); byEx.get(r.exhibitorId).push(r); }
const exInfo = new Map(rows.map((r) => [r.exhibitorId, { slug: r.eventSlug, name: r.companyName, domain: domainOf(r.websiteUrl), cli: r.ex_cli }]));
for (const k of A.companies) if (!exInfo.has(k.exhibitorId)) exInfo.set(k.exhibitorId, { slug: k.eventSlug, name: k.companyName, domain: k.domain, cli: null });
const nameDup = (list) => { const s = new Set(); let d = 0; for (const r of list) { const k = `${(r.email || '').toLowerCase()}|${norm(r.fullName)}`; if (s.has(k)) d++; else s.add(k); } return d; };

// ---------- A. latest batch ----------
const latest = [];
for (const [exId, list] of byEx) {
  const mine = list.filter((r) => batchSet.has(r.id)); if (!mine.length) continue;
  const info = exInfo.get(exId); const tab = tabBy.get(exId);
  const last = mine.map((r) => r.created).sort().pop();
  latest.push({
    exhibitorId: exId, slug: info.slug, event: evName(info.slug), company: info.name, domain: info.domain ?? '',
    newContacts: mine.length, duplicatesInNew: nameDup(mine), existingBefore: (preBatchDb.get(exId) ?? 0) + (tab ? tab.fileContacts + tab.directoryAdded : 0), existingBeforeDb: preBatchDb.get(exId) ?? 0,
    displayedNow: tab?.people ?? null, dbRowsNow: list.length,
    contactLinkedIn: mine.filter((r) => r.personLinkedInUrl).length,
    companyLinkedIn: exLiAdded.has(exId) ? 'Added in this batch' : preBatchCli.get(exId) ? 'Verified (already on record)' : mine.some((r) => r.companyLinkedInUrl) ? 'On contacts' : 'None verified',
    companyLinkedInUrl: info.cli ?? mine.find((r) => r.companyLinkedInUrl)?.companyLinkedInUrl ?? '',
    phoneFallback: mine.filter((r) => r.mobileStatus === 'COMPANY' && r.mobile).length,
    lastCreatedUtc: last, lastCreatedIst: ist(last), status: `Updated – ${mine.length} new contact(s) saved`,
  });
}
latest.sort((a, b) => b.lastCreatedUtc.localeCompare(a.lastCreatedUtc) || a.event.localeCompare(b.event) || a.company.localeCompare(b.company));

// ---------- B. earlier updates ----------
const EARLIER = {
  '100-technobuild-yekaterinburg-2026-09-29': 'TECHNOBUILD', 'aaos-annual-meeting-las-vegas-nv-2027-03-03': 'AAOS Annual Meeting', 'bett-show-london-2027-01-20': 'BETT London',
  'dts-dental-technology-showcase-birmingham-2027-05-14': 'DTS Dental', 'aquatech-amsterdam-amsterdam-2027-03-09': 'Aquatech Amsterdam', 'pumps-and-valves-zurich-zurich-2027-12-01': 'Pumps & Valves Zurich',
  'hd-expo-conference-las-vegas-nv-2027-05-04': 'HD Expo', 'adf-congres-paris-2026-11-24': 'ADF Congress', 'adhesion-and-bonding-expo-tokyo-chiba-2026-09-30': 'Adhesion & Bonding Tokyo',
  'advanced-engineering-belgium-ghent-2027-05-26': 'Advanced Engineering – Belgium', 'advanced-textiles-expo-orlando-fl-2026-11-03': 'Advanced Textiles Expo', 'aestetica-napoli-2026-11-07': 'AESTETICA', 'accessabilities-expo-dubai-2026-10-19': 'AccessAbilities Dubai',
};
const contactFileFor = (domain) => { if (!domain) return null; const f = `data/company-contacts/${domain}.json`; return fs.existsSync(f) ? f : null; };
const earlier = [];
const exceptions = [];
for (const k of A.companies) {
  if (!EARLIER[k.eventSlug]) continue;
  const list = (byEx.get(k.exhibitorId) ?? []).filter((r) => !batchSet.has(r.id));
  const db = list.length, file = k.fileContacts;
  if (!db && !file) continue;
  const last = list.map((r) => r.created).sort().pop() ?? null;
  const cf = contactFileFor(k.domain);
  const commit = cf ? fileDates[cf] ?? null : null;
  if (file && !cf) exceptions.push([EARLIER[k.eventSlug], k.companyName, 'Contact-file list attached by name/exhibitor-id fallback key; file name not resolved by domain, so no commit date shown']);
  if (file && cf && !commit) exceptions.push([EARLIER[k.eventSlug], k.companyName, `Contact file ${cf} has no git commit date in this checkout`]);
  earlier.push({
    exhibitorId: k.exhibitorId, slug: k.eventSlug, event: EARLIER[k.eventSlug], company: k.companyName, domain: k.domain ?? '',
    dbContacts: db, dbDuplicates: nameDup(list), fileContacts: file, displayedNow: k.people,
    sources: [...new Set(list.map((r) => r.source))].join(', ') + (file ? `${db ? ', ' : ''}contact file` : ''),
    contactLinkedIn: list.filter((r) => r.personLinkedInUrl).length + (A.people.filter((p) => p.exhibitorId === k.exhibitorId && p.source === 'file' && p.personLinkedInUrl).length),
    companyLinkedIn: exInfo.get(k.exhibitorId)?.cli || list.find((r) => r.companyLinkedInUrl)?.companyLinkedInUrl ? 'Yes' : 'No',
    phoneFallback: list.filter((r) => r.mobileStatus === 'COMPANY' && r.mobile).length,
    lastCreatedUtc: last, lastCreatedIst: ist(last), contactFile: cf ?? (file ? '(fallback key)' : ''), fileCommit: commit,
    evidence: [db ? `${db} ExhibitorContact row(s)` : null, file ? `${file} row(s) from repo contact file` : null].filter(Boolean).join(' + '),
    alsoInLatestBatch: latest.some((l) => l.exhibitorId === k.exhibitorId) ? 'YES' : '',
  });
}
earlier.sort((a, b) => (b.lastCreatedUtc ?? b.fileCommit ?? '').localeCompare(a.lastCreatedUtc ?? a.fileCommit ?? '') || a.event.localeCompare(b.event) || a.company.localeCompare(b.company));

// ---------- consolidated ----------
const cons = new Map(); // by exhibitor id (event-specific record)
for (const l of latest) cons.set(l.exhibitorId, { exhibitorId: l.exhibitorId, event: l.event, company: l.company, domain: l.domain, key: companyKey(l.domain, l.company), batches: 'Latest 51-event batch', newestUtc: l.lastCreatedUtc, newestKind: 'DB createdAt', dbContacts: l.dbRowsNow, fileContacts: tabBy.get(l.exhibitorId)?.fileContacts ?? 0, displayedNow: l.displayedNow });
for (const e of earlier) {
  const x = cons.get(e.exhibitorId);
  if (x) { x.batches += ' + Earlier'; continue; }
  cons.set(e.exhibitorId, { exhibitorId: e.exhibitorId, event: e.event, company: e.company, domain: e.domain, key: companyKey(e.domain, e.company), batches: 'Earlier', newestUtc: e.lastCreatedUtc ?? e.fileCommit ?? '', newestKind: e.lastCreatedUtc ? 'DB createdAt' : e.fileCommit ? 'Git commit of contact file (not a DB time)' : 'No timestamp available', dbContacts: e.dbContacts, fileContacts: e.fileContacts, displayedNow: e.displayedNow });
}
const consList = [...cons.values()].sort((a, b) => (b.newestUtc || '').localeCompare(a.newestUtc || '') || a.company.localeCompare(b.company));
const keyEvents = new Map(); for (const x of consList) { if (!keyEvents.has(x.key)) keyEvents.set(x.key, new Set()); keyEvents.get(x.key).add(x.event); }
for (const x of consList) x.otherEvents = [...keyEvents.get(x.key)].filter((e) => e !== x.event).join('; ');

// ---------- checks ----------
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const latestDistinct = new Set(latest.map((l) => companyKey(l.domain, l.company))).size;
const earlierDistinct = new Set(earlier.map((l) => companyKey(l.domain, l.company))).size;
const checks = [
  ['Ledger net inserts (inserts − cleanup removals) all present in DB', batchIds.length === rows.filter((r) => batchSet.has(r.id)).length, `${rows.filter((r) => batchSet.has(r.id)).length} of ${batchIds.length}`],
  ['Net new contacts = 1,878', batchIds.length === 1878, String(batchIds.length)],
  ['Companies (event records) with new contacts = 441', latest.length === 441, String(latest.length)],
  ['Per-company new counts add up to the net total', sum(latest, (l) => l.newContacts) === batchIds.length, `${sum(latest, (l) => l.newContacts)}`],
  ['Rows removed by cleanup are absent from the DB', removedStillPresent === 0, `${removed.size} removed, ${removedStillPresent} still present`],
  ['No latest-batch row belongs to BETT', !latest.some((l) => l.slug === 'bett-show-london-2027-01-20'), 'BETT used as reference only'],
  ['No duplicate rows inside the new contacts of a company', sum(latest, (l) => l.duplicatesInNew) === 0, String(sum(latest, (l) => l.duplicatesInNew))],
  ['Every latest-batch company shows ≥ its DB rows on the People tab', latest.every((l) => (l.displayedNow ?? 0) >= l.dbRowsNow), 'People tab rebuilt via app code'],
  ['Every earlier company has DB rows or a repo contact list on its tab', earlier.every((e) => e.dbContacts + e.fileContacts > 0), String(earlier.length)],
  ['Company-level contacts (CompanyContact table) excluded', true, `${companyContactRows} rows not counted`],
  ['Directory contact (exhibitor\'s own listing) not counted as an upload', true, 'shown on tabs, excluded from "new"/"earlier" counts'],
];
const failed = checks.filter((c) => !c[1]);
for (const e of earlier.filter((x) => x.dbDuplicates)) exceptions.push([e.event, e.company, `${e.dbDuplicates} duplicate DB row(s) (same name/email) in earlier data — counted as displayed`]);
exceptions.push(['(BETT London)', '—', 'Used as master reference in the latest batch; not updated by it. Its 119 DB rows (2026-12-10) and contact files are listed under Earlier.']);
exceptions.push(['(Calgary Boat & Outdoors #79)', '—', 'Duplicate listing of #78; skipped in the latest batch. Neither listing has contacts.']);
for (const x of A.crossEventFileLists) for (const s of x.events) if (s !== 'bett-show-london-2027-01-20') exceptions.push([catalogName[s] ?? s, x.key, 'BETT contact file also shows here via shared domain — not an update of this event; excluded']);
exceptions.push(['(AAOS / TECHNOBUILD)', '—', 'Their original discovery report folders (reports/contact-discovery/aaos, /technobuild) are no longer in the checkout; evidence = DB rows (created 2026-12-13) + reports/linkedin-update ledger/backup.']);

// ---------- event-wise ----------
const evSum = new Map();
for (const l of latest) { const e = evSum.get(l.event) ?? { event: l.event, phase: 'Latest 51-event batch', companies: 0, newContacts: 0, earlierDb: 0, file: 0, last: '' }; e.companies++; e.newContacts += l.newContacts; e.last = [e.last, l.lastCreatedUtc].sort().pop(); evSum.set(l.event, e); }
for (const x of earlier) { const k = `${x.event} (earlier)`; const e = evSum.get(k) ?? { event: x.event, phase: 'Earlier', companies: 0, newContacts: 0, earlierDb: 0, file: 0, last: '' }; e.companies++; e.earlierDb += x.dbContacts; e.file += x.fileContacts; e.last = [e.last, x.lastCreatedUtc ?? ''].sort().pop(); evSum.set(k, e); }
const evRows = [...evSum.values()].sort((a, b) => (b.last || '').localeCompare(a.last || ''));

// ---------- outputs ----------
const H1 = ['Sl. No.', 'Event', 'Company (as in CRM)', 'Domain', 'New Contacts Uploaded', 'Existing Before Batch (tab)', 'of which DB rows', 'Total Displayed in People Tab Now', 'Contact LinkedIn Added', 'Company LinkedIn', 'Company LinkedIn URL', 'Company Phone Fallback (contacts)', 'Latest Insert (UTC, DB createdAt)', 'Latest Insert (IST)', 'Status', 'Exhibitor ID'];
const S1 = latest.map((l, i) => [i + 1, l.event, l.company, l.domain, l.newContacts, l.existingBefore, l.existingBeforeDb, l.displayedNow, l.contactLinkedIn ? `Yes (${l.contactLinkedIn})` : 'No', l.companyLinkedIn, l.companyLinkedInUrl, l.phoneFallback ? `Yes (${l.phoneFallback})` : 'No', l.lastCreatedUtc, l.lastCreatedIst, l.status, l.exhibitorId]);
const H2 = ['Sl. No.', 'Event', 'Company (as in CRM)', 'Domain', 'Saved DB Contacts', 'Repo Contact-file Contacts', 'Total Displayed in People Tab Now', 'Contact LinkedIn', 'Company LinkedIn', 'Company Phone Fallback (contacts)', 'Latest DB Insert (UTC)', 'Latest DB Insert (IST)', 'Contact File', 'Contact File Git Commit (not a DB time)', 'Evidence', 'Also Updated in Latest Batch', 'Exhibitor ID'];
const S2 = earlier.map((e, i) => [i + 1, e.event, e.company, e.domain, e.dbContacts, e.fileContacts, e.displayedNow, e.contactLinkedIn ? `Yes (${e.contactLinkedIn})` : 'No', e.companyLinkedIn, e.phoneFallback ? `Yes (${e.phoneFallback})` : 'No', e.lastCreatedUtc ?? '', e.lastCreatedIst, e.contactFile, e.fileCommit ?? '', e.evidence, e.alsoInLatestBatch, e.exhibitorId]);
const H3 = ['Sl. No.', 'Company (as in CRM)', 'Event', 'Domain', 'Update Phase', 'Newest Update (UTC)', 'Timestamp Type', 'DB Contacts Now', 'Contact-file Contacts', 'Total Displayed Now', 'Same Company Also Updated In', 'Distinct-Company Key', 'Exhibitor ID'];
const S3 = consList.map((x, i) => [i + 1, x.company, x.event, x.domain, x.batches, x.newestUtc, x.newestKind, x.dbContacts, x.fileContacts, x.displayedNow, x.otherEvents, x.key, x.exhibitorId]);
const H4 = ['Event', 'Phase', 'Companies Updated', 'New Contacts (latest batch)', 'Earlier DB Contacts', 'Earlier Contact-file Contacts', 'Newest DB Insert (UTC)'];
const S4 = evRows.map((e) => [e.event, e.phase, e.companies, e.newContacts, e.earlierDb, e.file, e.last]);
const allDistinct = new Set(consList.map((x) => x.key)).size;
const newestDb = rows.map((r) => r.created).sort().pop();
const recon = [
  ['Companies updated in the latest batch (event records)', latest.length], ['…distinct companies', latestDistinct], ['Net new contacts uploaded (latest batch)', batchIds.length],
  ['Companies updated earlier (event records)', earlier.length], ['…distinct companies', earlierDistinct], ['Event records updated in both phases', consList.filter((x) => x.batches.includes('+')).length],
  ['Total event-specific company records updated', consList.length], ['Total DISTINCT companies (domain, else name)', allDistinct],
  ['Earlier contacts saved in DB', sum(earlier, (e) => e.dbContacts)], ['Earlier contacts from repo contact files', sum(earlier, (e) => e.fileContacts)],
  ['Latest database insert (UTC)', newestDb], ['Latest database insert (IST)', ist(newestDb)],
  ['Latest batch: companies with contact LinkedIn profiles', latest.filter((l) => l.contactLinkedIn).length], ['Latest batch: companies with Company LinkedIn', latest.filter((l) => l.companyLinkedIn !== 'None verified').length], ['Latest batch: companies with phone fallbacks', latest.filter((l) => l.phoneFallback).length],
  ['Earlier: companies with contact LinkedIn', earlier.filter((e) => e.contactLinkedIn).length], ['Earlier: companies with Company LinkedIn', earlier.filter((e) => e.companyLinkedIn === 'Yes').length], ['Earlier: companies with phone fallbacks', earlier.filter((e) => e.phoneFallback).length],
  ['Companies with incomplete update evidence', exceptions.filter((x) => !x[0].startsWith('(') && !/shared domain/.test(x[2])).length],
];
const S5 = [...checks.map((c) => ['CHECK', c[0], c[1] ? 'PASS' : 'FAIL', c[2]]), ...recon.map((r) => ['RECONCILIATION', r[0], '', String(r[1])]), ...exceptions.map((x) => ['EXCEPTION', `${x[0]} — ${x[1]}`, '', x[2]])];

// CSV (consolidated, one row per event-specific company record)
const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csvH = ['Sl. No.', 'Phase', 'Event', 'Company (as in CRM)', 'Domain', 'New Contacts (latest batch)', 'Earlier DB Contacts', 'Contact-file Contacts', 'Total Displayed Now', 'Contact LinkedIn', 'Company LinkedIn', 'Phone Fallback Contacts', 'Newest Update (UTC)', 'Timestamp Type', 'Same Company Also In', 'Exhibitor ID'];
const lat = new Map(latest.map((l) => [l.exhibitorId, l])), ear = new Map(earlier.map((e) => [e.exhibitorId, e]));
const csvRows = consList.map((x, i) => { const l = lat.get(x.exhibitorId), e = ear.get(x.exhibitorId); return [i + 1, x.batches, x.event, x.company, x.domain, l?.newContacts ?? 0, e?.dbContacts ?? 0, x.fileContacts, x.displayedNow, (l?.contactLinkedIn ?? 0) + (e?.contactLinkedIn ?? 0), l ? l.companyLinkedIn : e?.companyLinkedIn, (l?.phoneFallback ?? 0) + (e?.phoneFallback ?? 0), x.newestUtc, x.newestKind, x.otherEvents, x.exhibitorId]; });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(OUT + 'latest-updated-companies.csv', '﻿' + [csvH, ...csvRows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n');

// Markdown
const md = []; const mdT = (h, r) => { md.push(`| ${h.join(' | ')} |`, `|${h.map(() => '---').join('|')}|`, ...r.map((x) => `| ${x.map((v) => String(v ?? '').replace(/\|/g, '/')).join(' | ')} |`), ''); };
md.push('# People Tab Updates — Company-wise List', '', `Generated ${new Date().toISOString()} (read-only). Sources: live \`ExhibitorContact\`/\`EventExhibitor\` rows, \`batch-50/ledger.jsonl\` (insert ids minus cleanup removals), the pre-batch backup, and every People tab rebuilt through the app's own code path. Timestamps are database \`createdAt\` (stored in UTC) unless marked as a git commit date.`, '');
md.push('## Reconciliation', ''); mdT(['Measure', 'Value'], recon);
md.push('## Checks', ''); mdT(['Check', 'Result', 'Detail'], checks.map((c) => [c[0], c[1] ? 'PASS' : 'FAIL', c[2]]));
md.push('## Event-wise summary (newest first)', ''); mdT(H4, S4);
md.push(`## A. Latest 51-event batch — ${latest.length} companies, ${batchIds.length} new contacts (newest first)`, ''); mdT(['#', 'Event', 'Company', 'New', 'Before', 'Shown now', 'Contact LI', 'Company LinkedIn', 'Phone fallback', 'Latest insert (IST)'], latest.map((l, i) => [i + 1, l.event, l.company, l.newContacts, l.existingBefore, l.displayedNow, l.contactLinkedIn || '-', l.companyLinkedIn, l.phoneFallback || '-', l.lastCreatedIst]));
md.push(`## B. Earlier updates — ${earlier.length} companies (newest first)`, ''); mdT(['#', 'Event', 'Company', 'DB contacts', 'Contact-file contacts', 'Shown now', 'Contact LI', 'Company LinkedIn', 'Latest DB insert (IST)', 'Contact-file git commit', 'Also in latest batch'], earlier.map((e, i) => [i + 1, e.event, e.company, e.dbContacts, e.fileContacts, e.displayedNow, e.contactLinkedIn || '-', e.companyLinkedIn, e.lastCreatedIst || '—', e.fileCommit ? e.fileCommit.slice(0, 16) : (e.fileContacts ? 'n/a' : ''), e.alsoInLatestBatch]));
md.push('## Exceptions and unverifiable items', ''); mdT(['Event', 'Company', 'Note'], exceptions);
fs.writeFileSync(OUT + 'latest-updated-companies.md', md.join('\n'));

// XLSX
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const col = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const sheetXml = (head, data) => {
  const all = [head, ...data];
  const w = head.map((_, i) => Math.min(55, Math.max(9, ...all.slice(0, 400).map((r) => String(r[i] ?? '').length + 2))));
  const body = all.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => { const ref = `${col(ci)}${ri + 1}`; const st = ri === 0 ? 1 : typeof v === 'number' ? 3 : 2; return typeof v === 'number' ? `<c r="${ref}" s="${st}"><v>${v}</v></c>` : `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${esc(v ?? '')}</t></is></c>`; }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${w.map((x, i) => `<col min="${i + 1}" max="${i + 1}" width="${x}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData><autoFilter ref="A1:${col(head.length - 1)}${all.length}"/></worksheet>`;
};
const sheets = [['Latest 51-event batch', H1, S1], ['Earlier event updates', H2, S2], ['Consolidated company list', H3, S3], ['Event-wise summary', H4, S4], ['Verification and exceptions', ['Type', 'Item', 'Result', 'Detail'], S5]];
const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts><fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFD0D7E2"/></left><right style="thin"><color rgb="FFD0D7E2"/></right><top style="thin"><color rgb="FFD0D7E2"/></top><bottom style="thin"><color rgb="FFD0D7E2"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf borderId="1" applyBorder="1"/><xf borderId="1" numFmtId="164" applyBorder="1" applyNumberFormat="1"/></cellXfs></styleSheet>`;
const files = {
  '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
  '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s[0])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(s[0])}'!$A$1:$${col(s[1].length - 1)}$${s[2].length + 1}</definedName>`).join('')}</definedNames></workbook>`,
  'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  'xl/styles.xml': styles,
};
sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s[1], s[2]); });
const parts = [], central = []; let off = 0;
for (const [name, text] of Object.entries(files)) {
  const data = Buffer.from(text, 'utf8'), comp = zlib.deflateRawSync(data), crc = zlib.crc32(data), nb = Buffer.from(name);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
  parts.push(lh, nb, comp);
  const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
  central.push(ch, nb); off += 30 + nb.length + comp.length;
}
const cd = Buffer.concat(central), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
fs.writeFileSync(OUT + 'latest-updated-companies.xlsx', Buffer.concat([...parts, cd, end]));
fs.writeFileSync(OUT + 'summary.json', JSON.stringify({ recon, checks, exceptions, evRows }, null, 1));
console.log(JSON.stringify({ recon, failed: failed.map((f) => f[0] + ': ' + f[2]), exceptions: exceptions.length }, null, 1));
if (failed.length) process.exitCode = 2;
