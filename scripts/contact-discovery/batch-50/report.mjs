// Builds the required report files from actual execution artefacts (inventory, scans, upload-progress, ledger,
// DB read-back, frontend-verification). No estimates.
import fs from 'node:fs';
import { client } from './db.mjs';
const ev = JSON.parse(fs.readFileSync('events.json', 'utf8'));
const inv = JSON.parse(fs.readFileSync('inventory.json', 'utf8'));
const prog = fs.existsSync('upload-progress.json') ? JSON.parse(fs.readFileSync('upload-progress.json', 'utf8')) : {};
const fe = fs.existsSync('frontend-verification.json') ? JSON.parse(fs.readFileSync('frontend-verification.json', 'utf8')) : null;
const ledger = fs.existsSync('ledger.jsonl') ? fs.readFileSync('ledger.jsonl', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const timing = JSON.parse(fs.readFileSync('timing.json', 'utf8'));
const removed = new Set(ledger.filter((l) => l.op === 'removed-by-cleanup').map((l) => l.id));
const removedNames = new Set(ledger.filter((l) => l.op === 'removed-by-cleanup').map((l) => l.fullName));
for (const p of Object.values(prog)) { const before = p.insertedIds?.length ?? 0; p.insertedIds = (p.insertedIds || []).filter((id) => !removed.has(id)); p.inserted = p.insertedIds.length; p.removedByCleanup = before - p.inserted; p.people = (p.people || []).filter((x) => !removedNames.has(x.fullName)); p.found = p.people.length; }
const scans = new Map();
for (const f of fs.readdirSync('.').filter((f) => /^scan.*\.jsonl$/.test(f)))
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); if (!scans.has(r.id)) scans.set(r.id, r); } catch {} }
const SKIP = { 'bett-show-london-2027-01-20': 'Skipped – Master reference (BETT SHOW not modified)', 'calgary-boat-and-outdoors-show-calgary-ab-2027-02-19-31416': 'Skipped – Duplicate (same 15 companies as #78)' };
const c = await client();
const slugs = ev.map((e) => e[2]).filter(Boolean);
const db = (await c.query(`SELECT e.id, e."eventSlug", count(x.id)::int contacts, count(x.id) FILTER (WHERE x.source='public-web' AND x."createdAt" >= $2)::int new_today,
  count(x.id) FILTER (WHERE coalesce(x.mobile,'')<>'')::int with_mobile, count(x.id) FILTER (WHERE x."mobileStatus"='COMPANY')::int company_fallback,
  count(x.id) FILTER (WHERE coalesce(x."personLinkedInUrl",'')<>'')::int with_li, count(x.id) FILTER (WHERE coalesce(x.email,'')<>'')::int with_email,
  count(x.id) FILTER (WHERE coalesce(x."companyLinkedInUrl",'')<>'')::int with_cli, e."companyLinkedInUrl" cli
  FROM "EventExhibitor" e LEFT JOIN "ExhibitorContact" x ON x."exhibitorId"=e.id WHERE e."eventSlug" = ANY($1) GROUP BY e.id`, [slugs, timing.start])).rows;
const dbBy = new Map(db.map((r) => [r.id, r]));
await c.end();
const statusOf = (x) => {
  if (SKIP[x.eventSlug]) return SKIP[x.eventSlug];
  if (!x.websiteUrl) return 'Not Researched – No website on record';
  const s = scans.get(x.id); const p = prog[x.id];
  if (!s) return 'Pending – Not scanned';
  if (!s.pages?.length) return `Failed – Website unavailable (${(s.errors?.[0] || '').slice(0, 40)})`;
  if (!p) return 'Pending – Scanned, not uploaded';
  if (p.inserted > 0) return 'Completed';
  if (p.found > 0) return 'Skipped – Duplicate';
  return 'Completed – No Contacts Found';
};
const companies = inv.exhibitors.map((x) => {
  const p = prog[x.id] || {}; const d = dbBy.get(x.id) || {};
  return { event: ev.find((e) => e[2] === x.eventSlug), x, p, d, status: statusOf(x), scan: scans.get(x.id) };
}).sort((a, b) => a.event[0] - b.event[0] || a.x.companyName.localeCompare(b.x.companyName));
const evRows = ev.map((e) => {
  const cs = companies.filter((k) => k.event[2] === e[2] && e[2]);
  const n = (f) => cs.filter(f).length; const sum = (f) => cs.reduce((a, k) => a + (f(k) || 0), 0);
  return { no: e[0], name: e[1], slug: e[2] ?? 'NOT FOUND (no exhibitor records in CRM)', supplied: e[3], crm: cs.length, withWebsite: n((k) => k.x.websiteUrl),
    researched: n((k) => k.scan && !SKIP[e[2]]), failed: n((k) => k.status.startsWith('Failed')), withPeople: n((k) => k.p.found > 0), found: sum((k) => k.p.found), uploaded: sum((k) => k.p.inserted),
    dupes: sum((k) => k.p.duplicates?.length), enriched: n((k) => k.p.enrichedMobile || k.p.enrichedCompanyLinkedIn), mobileUpdates: sum((k) => (k.p.newContactMobileFallback || 0) + (k.p.enrichedMobile || 0)),
    cliUpdated: sum((k) => k.p.exhibitorLinkedInUpdated), contactsNow: sum((k) => k.d.contacts), withLiNow: sum((k) => k.d.with_li), withEmailNow: sum((k) => k.d.with_email), withMobileNow: sum((k) => k.d.with_mobile), fallbackNow: sum((k) => k.d.company_fallback), withCliNow: sum((k) => k.d.with_cli),
    status: !e[2] ? 'NOT FOUND' : SKIP[e[2]] ? SKIP[e[2]] : cs.filter((k) => k.x.websiteUrl).length === 0 ? 'Not researched – no websites on record' : n((k) => k.status.startsWith('Pending')) ? 'Partially processed' : 'Processed (all exhibitors with a website)' };
});
const T = (k) => evRows.reduce((a, r) => a + (typeof r[k] === 'number' ? r[k] : 0), 0);
const allNew = companies.flatMap((k) => (k.p.people || []).filter((_, i) => i < 10).map((p) => ({ k, p })));
const insertedPeople = companies.reduce((a, k) => a + (k.p.inserted || 0), 0);
const discovered = companies.reduce((a, k) => a + (k.p.found || 0), 0);
const insertedWithLi = companies.reduce((a, k) => a + (k.p.people || []).filter((p) => p.personLinkedInUrl).length, 0);
const insertedWithEmail = companies.reduce((a, k) => a + (k.p.people || []).filter((p) => p.email).length, 0);
const ops = (op) => ledger.filter((l) => l.op === op).length;
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
// 2. company-by-company CSV
fs.writeFileSync('company-by-company-report.csv', csv([['Sl.No', 'Event No', 'Event', 'Event Slug', 'Exhibitor ID', 'Exhibitor Name', 'Website', 'People Found', 'New People Uploaded', 'Duplicates Skipped', 'Existing Contacts Before', 'Existing People Enriched (mobile)', 'Existing People Enriched (company LinkedIn)', 'Mobile Numbers Updated', 'Company Phone Used', 'Company Phone Source', 'Company LinkedIn Available', 'Company LinkedIn URL', 'Company LinkedIn Source', 'Company LinkedIn Saved to Company Record', 'People Tab Contacts Now (DB)', 'Status', 'Source Pages'],
  ...companies.map((k, i) => [i + 1, k.event[0], k.event[1], k.x.eventSlug, k.x.id, k.x.companyName, k.x.websiteUrl ?? '', k.p.found ?? 0, k.p.inserted ?? 0, k.p.duplicates?.length ?? 0, k.p.existingBefore ?? (k.d.contacts ?? 0), k.p.enrichedMobile ?? 0, k.p.enrichedCompanyLinkedIn ?? 0, (k.p.newContactMobileFallback ?? 0) + (k.p.enrichedMobile ?? 0), k.p.companyPhone?.value ?? '', k.p.companyPhone?.source ?? '', (k.p.companyLinkedIn?.value || k.d.cli) ? 'YES' : 'NO', k.p.companyLinkedIn?.value ?? k.d.cli ?? '', k.p.companyLinkedIn?.source ?? '', k.p.exhibitorLinkedInUpdated ? 'YES (new)' : '', k.d.contacts ?? 0, k.status, (k.p.sourcePages || k.scan?.pages || []).join(' ')])]));
// 4. event-wise summary CSV
fs.writeFileSync('event-wise-summary.csv', csv([['No.', 'Event Name', 'Event Slug', 'Supplied Exhibitors', 'CRM Exhibitors', 'With Website', 'Researched', 'Research Failures', 'Exhibitors with People Found', 'People Found', 'New People Uploaded', 'Duplicates Skipped', 'Mobile Numbers Updated', 'Company LinkedIn Saved (company records)', 'People Tab Contacts Now', 'With Contact LinkedIn', 'With Email', 'With Mobile', 'Of which Company-Phone Fallback', 'With Company LinkedIn', 'Status'],
  ...evRows.map((r) => [r.no, r.name, r.slug, r.supplied, r.crm, r.withWebsite, r.researched, r.failed, r.withPeople, r.found, r.uploaded, r.dupes, r.mobileUpdates, r.cliUpdated, r.contactsNow, r.withLiNow, r.withEmailNow, r.withMobileNow, r.fallbackNow, r.withCliNow, r.status])]));
// 3. research progress JSON
fs.writeFileSync('research-progress.json', JSON.stringify({ generatedAt: new Date().toISOString(), checkpoint: { uploadProgressFile: 'upload-progress.json', scanFiles: [...fs.readdirSync('.').filter((f) => /^scan.*\.jsonl$/.test(f))], ledger: 'ledger.jsonl', backup: JSON.parse(fs.readFileSync('backup-done.json', 'utf8')) },
  events: evRows, companies: companies.map((k) => ({ eventNo: k.event[0], eventSlug: k.x.eventSlug, exhibitorId: k.x.id, companyId: k.x.id, companyName: k.x.companyName, website: k.x.websiteUrl, researchStatus: k.status, uploadStatus: k.p.uploadStatus ?? 'Not Uploaded', errors: k.scan?.pages?.length ? [] : k.scan?.errors ?? [], sourcePages: k.p.sourcePages ?? k.scan?.pages ?? [], companyPhone: k.p.companyPhone ?? null, companyLinkedIn: k.p.companyLinkedIn ?? null, contacts: (k.p.people || []).map((p) => ({ ...p, uploaded: !(k.p.duplicates || []).includes(p.fullName) })), insertedIds: k.p.insertedIds ?? [] })) }));
const mdT = (h, rows) => [`| ${h.join(' | ')} |`, `|${h.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((v) => String(v ?? '').replace(/\|/g, '/')).join(' | ')} |`)].join('\n');
const elapsed = Math.round((new Date(timing.end) - new Date(timing.start)) / 60000);
const feT = fe ? Object.values(fe.events).reduce((a, s) => { for (const k in s) a[k] = (a[k] ?? 0) + s[k]; return a; }, {}) : null;
const summary = {
  eventsSupplied: ev.length, eventsIdentified: ev.filter((e) => e[2]).length, crmExhibitors: inv.exhibitors.length, supplied: ev.reduce((a, e) => a + e[3], 0),
  researched: T('researched'), withPeople: T('withPeople'), failures: T('failed'), noContacts: companies.filter((k) => k.status === 'Completed – No Contacts Found').length,
  discovered, insertedPeople, insertedWithLi, insertedWithEmail, dupes: T('dupes'),
  companiesUpdated: companies.filter((k) => k.p.inserted > 0 || k.p.enrichedMobile || k.p.enrichedCompanyLinkedIn || k.p.exhibitorLinkedInUpdated).length,
  enrichedCompanies: companies.filter((k) => k.p.enrichedMobile || k.p.enrichedCompanyLinkedIn).length,
  ledgerInsert: ops('insert') - removed.size, removedByCleanup: removed.size, ledgerMobile: ops('contact-mobile'), ledgerCli: ops('contact-companyLinkedIn'), ledgerExCli: ops('exhibitor-companyLinkedIn'),
  newWithFallback: companies.reduce((a, k) => a + (k.p.newContactMobileFallback || 0), 0), newWithCli: 0,
  noWebsite: companies.filter((k) => k.status.startsWith('Not Researched')).length, pending: companies.filter((k) => k.status.startsWith('Pending')).length,
};
summary.newWithCli = db.reduce((a, r) => a, 0);
fs.writeFileSync('summary.json', JSON.stringify({ summary, evRows, fe: feT, timing }, null, 1));
const evTable = mdT(['No.', 'Event Name', 'Event Slug', 'Supplied', 'CRM Exhibitors', 'With Website', 'Researched', 'People Found', 'New People Uploaded', 'Failed', 'Status'], evRows.map((r) => [r.no, r.name, r.slug, r.supplied, r.crm, r.withWebsite, r.researched, r.found, r.uploaded, r.failed, r.status]));
fs.writeFileSync('event-wise-summary.md', `# Event-wise summary — 50-event batch\n\nGenerated ${new Date().toISOString()} from the live CRM database and execution files.\n\n${evTable}\n\n**Totals:** supplied ${summary.supplied} · CRM exhibitors ${summary.crmExhibitors} · researched ${summary.researched} · people found ${discovered} · uploaded ${insertedPeople}\n\n## People-tab state now (database)\n\n${mdT(['No.', 'Event', 'People Tab Contacts', 'With Contact LinkedIn', 'With Email', 'With Mobile', 'Company-phone fallback', 'With Company LinkedIn', 'Company LinkedIn saved to company records'], evRows.map((r) => [r.no, r.name, r.contactsNow, r.withLiNow, r.withEmailNow, r.withMobileNow, r.fallbackNow, r.withCliNow, r.cliUpdated]))}\n`);
fs.writeFileSync('companies-sample.json', JSON.stringify(allNew.slice(0, 50).map(({ k, p }) => ({ company: k.x.companyName, ...p })), null, 1));
console.log(JSON.stringify(summary, null, 1));
console.log('frontend', JSON.stringify(feT));
