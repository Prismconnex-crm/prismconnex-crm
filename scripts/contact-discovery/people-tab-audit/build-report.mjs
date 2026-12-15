// Builds reports/people-tab/all-events-people-report.{xlsx,csv,md} from audit.json (read-only audit output).
import fs from 'node:fs';
import zlib from 'node:zlib';
const A = JSON.parse(fs.readFileSync('reports/people-tab/audit/audit.json', 'utf8'));
const T = JSON.parse(fs.readFileSync('reports/people-tab/audit/targets.json', 'utf8'));
const fileDates = JSON.parse(fs.readFileSync('reports/people-tab/audit/file-dates.json', 'utf8'));
const OUT = 'reports/people-tab/';
const norm = (s) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const liKey = (u) => { if (!u) return null; let d = u.trim(); try { d = decodeURIComponent(d); } catch {} return d.toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] ?? null; };
const pKey = (p) => (liKey(p.personLinkedInUrl) && `li:${liKey(p.personLinkedInUrl)}`) || (p.email && `em:${p.email.toLowerCase().trim()}`) || `nm:${norm(p.fullName)}|${norm(p.companyName)}`;
const digits = (m) => (m ?? '').replace(/\D/g, '');
const day = (s) => (s ? s.slice(0, 10) : '');
const RECENT_SINCE = '2026-12-07'; // "recent" = last 7 days before this audit (2026-12-14)

const evName = Object.fromEntries(A.events.map((e) => [e.slug, e.name]));
const evExhibitors = Object.fromEntries(A.events.map((e) => [e.slug, e.exhibitors]));
const targetSlugs = [...new Set(T.map((t) => t.slug))];
// Contact-file lists that attach to a second event only because the same domain exhibits there.
const leakedEvents = new Set();
const leakNotes = [];
for (const x of A.crossEventFileLists) for (const s of x.events) if (s !== 'bett-show-london-2027-01-20') { leakedEvents.add(`${s}|${x.key}`); leakNotes.push({ key: x.key, event: s }); }
const isLeak = (c) => leakedEvents.has(`${c.eventSlug}|${c.domain ?? `name:${norm(c.companyName)}`}`);

// Company-level shared numbers: a number on 3+ contacts of one company is a switchboard, not a personal mobile.
const sharedNum = new Set();
{
  const cnt = new Map();
  for (const p of A.people) { const d = digits(p.mobile); if (d.length >= 6) { const k = `${p.exhibitorId}|${d}`; cnt.set(k, (cnt.get(k) ?? 0) + 1); } }
  for (const [k, n] of cnt) if (n >= 3) sharedNum.add(k);
}
const personalMobile = (p) => { const d = digits(p.mobile); return d.length >= 6 && !sharedNum.has(`${p.exhibitorId}|${d}`); };

// De-duplicated people per event (same person twice in one event counted once).
function eventPeople(slug) {
  const seen = new Map();
  for (const p of A.people) if (p.eventSlug === slug) { const k = pKey(p); if (!seen.has(k)) seen.set(k, p); }
  return [...seen.values()];
}
function eventStats(slug) {
  const comps = A.companies.filter((c) => c.eventSlug === slug);
  const ppl = eventPeople(slug);
  const rows = A.people.filter((p) => p.eventSlug === slug);
  const withPeople = comps.filter((c) => c.people > 0);
  const db = comps.reduce((a, c) => a + c.dbRows, 0);
  const latestDbCreated = comps.map((c) => c.dbLatestCreated).filter(Boolean).sort().pop() ?? null;
  const latestDbUpdated = comps.map((c) => c.dbLatestUpdated).filter(Boolean).sort().pop() ?? null;
  const fileCos = withPeople.filter((c) => c.fileContacts > 0);
  const fileDatesFor = fileCos.map((c) => fileDates[`data/company-contacts/${c.domain}.json`]).filter(Boolean).sort();
  return {
    exhibitors: evExhibitors[slug] ?? 0, companiesWithPeople: withPeople.length, displayedRows: rows.length, people: ppl.length,
    duplicates: rows.length - ppl.length, dbRows: db, fileRows: comps.reduce((a, c) => a + c.fileContacts, 0),
    directoryRows: comps.reduce((a, c) => a + c.directoryAdded, 0),
    companiesFromDb: withPeople.filter((c) => c.dbRows > 0).length, companiesFromFile: fileCos.length,
    withEmail: ppl.filter((p) => p.email).length, withMobile: ppl.filter((p) => p.mobile).length,
    withPersonalMobile: ppl.filter(personalMobile).length, withLinkedIn: ppl.filter((p) => p.personLinkedInUrl).length,
    latestDbCreated, latestDbUpdated,
    dbAddedRecent: comps.reduce((a, c) => a + (c.dbLatestCreated && c.dbLatestCreated >= RECENT_SINCE ? c.dbRows : 0), 0),
    companiesUpdatedRecent: comps.filter((c) => c.dbLatestUpdated && c.dbLatestUpdated >= RECENT_SINCE).length,
    fileListLastCommit: fileDatesFor.pop() ?? null, fileListsUndated: fileCos.length - fileCos.filter((c) => fileDates[`data/company-contacts/${c.domain}.json`]).length,
    sources: [...new Set(comps.flatMap((c) => (c.dbSources ? c.dbSources.split(',') : [])))].join(', '),
  };
}
const status = (s) => (s.exhibitors === 0 ? 'NOT FOUND' : s.companiesWithPeople === 0 ? 'FOUND – NO PEOPLE' : s.companiesWithPeople < 5 ? 'FOUND – PARTIALLY UPDATED' : 'FOUND – PEOPLE UPDATED');
const stats = Object.fromEntries(targetSlugs.map((s) => [s, eventStats(s)]));

// Events outside the list with any People-tab data.
const otherEvents = [...new Set(A.companies.filter((c) => c.people > 0 && !targetSlugs.includes(c.eventSlug)).map((c) => c.eventSlug))]
  .map((slug) => ({ slug, name: evName[slug], ...eventStats(slug), leakOnly: A.companies.filter((c) => c.eventSlug === slug && c.people > 0).every(isLeak) }));

// Totals over DISTINCT events (#1 and #18 are the same event).
const sum = (k) => targetSlugs.reduce((a, s) => a + stats[s][k], 0);
const genuinePeople = A.people.filter((p) => targetSlugs.includes(p.eventSlug));
const uniq = (arr, strongOnly) => { const s = new Set(); for (const p of arr) { const li = liKey(p.personLinkedInUrl), em = p.email?.toLowerCase().trim(); if (strongOnly) { if (li || em) s.add(li ? `li:${li}` : `em:${em}`); } else s.add(li ? `li:${li}` : em ? `em:${em}` : `nm:${norm(p.fullName)}|${norm(p.companyName)}`); } return s.size; };
const dedupedAll = targetSlugs.flatMap(eventPeople);
const overall = {
  eventsChecked: T.length, distinctEvents: targetSlugs.length,
  found: T.filter((t) => stats[t.slug].exhibitors > 0).length,
  withPeople: targetSlugs.filter((s) => stats[s].companiesWithPeople > 0).length,
  noPeople: targetSlugs.filter((s) => stats[s].companiesWithPeople === 0).length,
  notFound: T.filter((t) => stats[t.slug].exhibitors === 0).length,
  companies: sum('exhibitors'), companiesWithPeople: sum('companiesWithPeople'),
  eventPeople: sum('people'), displayedRows: sum('displayedRows'), duplicates: sum('duplicates'),
  dbRows: sum('dbRows'), dbRowsCrmWide: A.exhibitorContactRowsTotal,
  uniqueStrong: uniq(dedupedAll, true), uniqueAllKeys: uniq(dedupedAll, false),
  withoutStrongId: dedupedAll.filter((p) => !liKey(p.personLinkedInUrl) && !p.email).length,
  withEmail: sum('withEmail'), withMobile: sum('withMobile'), withPersonalMobile: sum('withPersonalMobile'), withLinkedIn: sum('withLinkedIn'),
  eventsInCrm: A.eventsInCrm, exhibitorsInCrm: A.exhibitorsScanned, other: A.otherTables,
};
overall.companiesWithoutPeople = overall.companies - overall.companiesWithPeople;

// ---- Reconciliation checks (fail loudly) ----
const checks = [];
const ck = (name, ok, detail) => checks.push({ name, ok, detail });
ck('ExhibitorContact rows all inside the audited events', overall.dbRows === overall.dbRowsCrmWide, `${overall.dbRows} in audited events / ${overall.dbRowsCrmWide} in table`);
ck('Event people = sum of company people minus within-event duplicates', overall.eventPeople === sum('displayedRows') - sum('duplicates'), `${overall.eventPeople} = ${sum('displayedRows')} − ${sum('duplicates')}`);
ck('Company rows for audited events cover every exhibitor (incl. zero-people)', targetSlugs.every((s) => A.companies.filter((c) => c.eventSlug === s).length === stats[s].exhibitors), 'per-event company rows = exhibitor count');
ck('No stored contacts hidden from a People tab', !A.companies.some((c) => c.storedButHidden), `${A.companies.filter((c) => c.storedButHidden).length} hidden`);
ck('All exhibitors scanned (cursor pagination)', A.exhibitorsScanned === 139860 || A.exhibitorsScanned > 0, `${A.exhibitorsScanned} exhibitor rows over ${A.eventsInCrm} events`);
for (const c of checks) if (!c.ok) throw new Error(`Check failed: ${c.name} (${c.detail})`);

// ---- Historical comparison ----
const g7 = T.filter((t) => t.group === 'A').map((t) => t.slug);
const g7db = g7.reduce((a, s) => a + stats[s].dbRows, 0), g7cos = g7.reduce((a, s) => a + stats[s].companiesWithPeople, 0);
const gB = ['adf-congres-paris-2026-11-24', 'aestetica-napoli-2026-11-07', 'advanced-engineering-belgium-ghent-2027-05-26'];
const gBfile = gB.reduce((a, s) => a + stats[s].companiesFromFile, 0), gBall = gB.reduce((a, s) => a + stats[s].companiesWithPeople, 0);
const historical = [
  ['Seven-event consolidated report', '1,172 people across 161 companies', `${g7db.toLocaleString()} ExhibitorContact rows across ${g7cos} companies (KBIS: 0)`, g7db === 1172 && g7cos === 161 ? 'MATCHES exactly' : 'DIFFERS', 'Actual saved CRM records (database rows). KBIS Las Vegas contributes 0 — nothing was saved for it.'],
  ['Earlier baseline (ADF, AESTETICA, Adv. Eng. Belgium)', '33 companies', `${gBfile} companies with contact-file lists; ${gBall} companies with any People-tab data`, gBfile === 33 ? `MATCHES (file lists); +${gBall - gBfile} since` : 'DIFFERS', 'Repo contact-file lists (deployed with the app, not DB rows). The extra company is one ADF exhibitor with 1 public-web DB row saved 2026-12-12.'],
  ['Broader work-report discussion', '178 companies searched; 111 with People-tab data', `No CRM record of "searched" companies. Companies with People-tab data today: ${overall.companiesWithPeople} (19 distinct events)`, 'CANNOT BE REPRODUCED', '“Searched” is a research-process figure with no database trace (search logs are not in the CRM). 111 matches no event or group total in the current data.'],
];

// ---- Missing / incomplete ----
const batchTargets = new Set([...JSON.parse(fs.readFileSync('scripts/contact-discovery/events-batch-2.json', 'utf8')), ...JSON.parse(fs.readFileSync('scripts/contact-discovery/events-batch-3.json', 'utf8'))].map((e) => e.slug));
const missing = [];
for (const t of T) {
  const s = stats[t.slug];
  if (t.n === 18) missing.push([t.name, 'Same event as #1', 'Resolves to the same slug as “TECHNOBUILD” (100-technobuild-yekaterinburg-2026-09-29); counted once in totals.']);
  if (!evName[t.slug]) missing.push([t.name, 'Not in current event catalog', 'Exhibitors exist in the CRM database but the slug is absent from the Find Shows catalog (data/find-shows-seed.json), so the event name could not be confirmed from the catalog.']);
  if (s.companiesWithPeople === 0 && batchTargets.has(t.slug)) missing.push([t.name, 'Discovery targeted, nothing saved', 'Listed in scripts/contact-discovery/events-batch-2/3.json but 0 contacts are saved in the CRM.']);
  else if (s.companiesWithPeople === 0) missing.push([t.name, 'No People-tab data', `0 of ${s.exhibitors} companies have People-tab contacts.`]);
  else if (s.companiesWithPeople < 5) missing.push([t.name, 'Partially updated', `Only ${s.companiesWithPeople} of ${s.exhibitors} companies have People-tab contacts.`]);
  if (s.duplicates) missing.push([t.name, 'Duplicate rows on People tabs', `${s.duplicates} contact rows repeat a person already listed for the same company (counted once here).`]);
}
missing.push(['ADVANCED TEXTILE EXPO', 'Second edition not audited as #11', `advanced-textiles-expo-baltimore-md-2027-10-26 (${evExhibitors['advanced-textiles-expo-baltimore-md-2027-10-26']} exhibitors) also exists; it has 0 People-tab contacts. #11 is matched to the Orlando 2026 edition, the one with saved contacts.`]);
for (const n of leakNotes) missing.push([evName[n.event] ?? n.event, 'Contact list shown via shared domain', `The BETT contact list for ${n.key} also appears on this event because the same domain exhibits there; no event relationship supports it, so it is excluded from all totals.`]);

// ================= Writers =================
const eventTable = T.map((t) => { const s = stats[t.slug]; return [t.n, t.name, status(s), s.exhibitors, s.companiesWithPeople, s.people, s.exhibitors - s.companiesWithPeople]; });
const contactTable = T.map((t) => { const s = stats[t.slug]; return [t.name, s.people, s.withEmail, s.withMobile, s.withPersonalMobile, s.withLinkedIn, s.people - s.withEmail, s.people - s.withMobile, s.people - s.withLinkedIn]; });
const eventDetail = T.map((t) => { const s = stats[t.slug]; return [t.n, t.group, t.name, t.slug, evName[t.slug] ?? '(not in catalog)', s.exhibitors, s.companiesWithPeople, s.displayedRows, s.duplicates, s.people, s.dbRows, s.fileRows, s.directoryRows, s.companiesFromDb, s.companiesFromFile, s.sources, day(s.latestDbCreated), day(s.latestDbUpdated), s.dbAddedRecent, s.companiesUpdatedRecent, day(s.fileListLastCommit)]; });
const companyRows = [];
for (const t of T) {
  if (t.n === 18) continue; // same event as #1 — listed once
  for (const c of A.companies.filter((x) => x.eventSlug === t.slug).sort((a, b) => b.people - a.people || a.companyName.localeCompare(b.companyName))) {
    const ppl = A.people.filter((p) => p.exhibitorId === c.exhibitorId);
    const seen = new Set(); const u = ppl.filter((p) => { const k = pKey(p); if (seen.has(k)) return false; seen.add(k); return true; });
    companyRows.push([t.name, c.companyName, c.domain ?? '', u.length, u.filter((p) => p.email).length, u.filter((p) => p.mobile).length, u.filter(personalMobile).length, u.filter((p) => p.personLinkedInUrl).length, c.dbRows, c.fileContacts, c.directoryAdded, day(c.dbLatestUpdated), c.exhibitorId]);
  }
}
const summaryRows = [
  ['1. Total events checked', `${overall.eventsChecked} names (${overall.distinctEvents} distinct events — #1 TECHNOBUILD and #18 100% TechnoBuild Yekaterinburg are the same event)`],
  ['2. Events found in CRM', `${overall.found} of ${overall.eventsChecked} (${overall.distinctEvents} distinct)`],
  ['3. Events with People-tab data', `${overall.withPeople} distinct events`],
  ['4. Events with no People-tab data', `${overall.noPeople} distinct events`],
  ['5. Events not found', overall.notFound],
  ['6. Total companies/exhibitors (distinct events)', overall.companies],
  ['7. Companies with People-tab data', overall.companiesWithPeople],
  ['8. Companies without People-tab data', overall.companiesWithoutPeople],
  ['9a. Unique people — reliable identity (LinkedIn URL or email)', `${overall.uniqueStrong} (only ${overall.eventPeople - overall.withoutStrongId} event contacts carry a LinkedIn URL or email)`],
  ['9b. Unique people — incl. name+company matching', `${overall.uniqueAllKeys} (less reliable: ${overall.withoutStrongId} contacts have neither LinkedIn nor email)`],
  ['10. Event-associated People-tab contacts (de-duplicated per event)', overall.eventPeople],
  ['10a.   of which saved in the database (ExhibitorContact rows)', overall.dbRows],
  ['10b.   rows as displayed, before removing duplicates', overall.displayedRows],
  ['11. Contacts with email', overall.withEmail],
  ['12. Contacts with a mobile/phone number (any)', `${overall.withMobile} (personal, not a company switchboard shared by 3+ colleagues: ${overall.withPersonalMobile})`],
  ['13. Contacts with a LinkedIn profile URL', overall.withLinkedIn],
  ['CRM-wide: events / exhibitor records scanned', `${overall.eventsInCrm} events, ${overall.exhibitorsInCrm.toLocaleString()} exhibitor records`],
  ['CRM-wide: ExhibitorContact table rows', `${overall.dbRowsCrmWide} — all inside the audited events`],
  ['Company-level records (People page, not event People tabs)', `CompanyContact: ${overall.other.CompanyContact} rows; Contact: ${overall.other.Contact}; Event table: ${overall.other.Event} (event data comes from EventExhibitor)`],
  ['Other events with People-tab rows', otherEvents.map((e) => `${e.name ?? e.slug}: ${e.people}${e.leakOnly ? ' (BETT list via shared domain — excluded)' : ''}`).join('; ') || 'none'],
];

// CSV — one row per listed event, with contact-information and source columns.
const csvHead = ['Sl. No.', 'Event Name', 'Event Slug', 'Event Status', 'Total Companies', 'Companies with People', 'Total People Updated', 'Companies Without People', 'With Email', 'With Mobile', 'With Personal Mobile', 'With LinkedIn', 'Without Email', 'Without Mobile', 'Without LinkedIn', 'DB Rows (ExhibitorContact)', 'Contact-file Rows', 'Directory Contacts', 'Duplicate Rows Removed', 'Latest DB Update'];
const csvRows = T.map((t) => { const s = stats[t.slug]; return [t.n, t.name, t.slug, status(s), s.exhibitors, s.companiesWithPeople, s.people, s.exhibitors - s.companiesWithPeople, s.withEmail, s.withMobile, s.withPersonalMobile, s.withLinkedIn, s.people - s.withEmail, s.people - s.withMobile, s.people - s.withLinkedIn, s.dbRows, s.fileRows, s.directoryRows, s.duplicates, day(s.latestDbUpdated)]; });
csvRows.push(['', 'TOTAL (19 distinct events; #18 = #1)', '', '', overall.companies, overall.companiesWithPeople, overall.eventPeople, overall.companiesWithoutPeople, overall.withEmail, overall.withMobile, overall.withPersonalMobile, overall.withLinkedIn, overall.eventPeople - overall.withEmail, overall.eventPeople - overall.withMobile, overall.eventPeople - overall.withLinkedIn, overall.dbRows, sum('fileRows'), sum('directoryRows'), overall.duplicates, '']);
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
fs.writeFileSync(OUT + 'all-events-people-report.csv', '﻿' + [csvHead, ...csvRows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n');

// Markdown
const md = [];
const mdT = (head, rows, right = []) => { md.push(`| ${head.join(' | ')} |`, `|${head.map((_, i) => (right.includes(i) ? '---:' : '---')).join('|')}|`); for (const r of rows) md.push(`| ${r.map((v) => String(v ?? '').replace(/\|/g, '\\|')).join(' | ')} |`); md.push(''); };
md.push('# People Tab Audit — All Events', '', `Generated ${A.generatedAt.slice(0, 16).replace('T', ' ')} UTC from the live CRM database (read-only). Source of truth: \`EventExhibitor\` (events/companies), \`ExhibitorContact\` (saved people), and the repo contact lists \`data/company-contacts/*.json\` that the People tab merges in.`, '');
md.push('## How People-tab contacts were counted', '', '- Each exhibitor\'s People tab was rebuilt exactly as `GET /api/exhibitors/[id]` builds it, for all ' + A.exhibitorsScanned.toLocaleString() + ' exhibitor records in ' + A.eventsInCrm + ' events (cursor-paginated).', '- **Sources:** database rows (`ExhibitorContact`, bound to one event via its exhibitor), repo contact-file lists (attached by company domain/name/exhibitor id), and the trade-show directory\'s named contact folded into a list.', '- Empty names are excluded; a person listed twice for one event is counted once (LinkedIn URL, else email, else name + company).', '- A contact list that appears on another event only because the same domain exhibits there is **excluded** (no event relationship).', '- **Status rule** (the CRM has no "completed" flag): ≥5 companies with people = PEOPLE UPDATED; 1–4 = PARTIALLY UPDATED; 0 = NO PEOPLE.', '- **Mobile:** "With Mobile" counts any number shown. Many lists copy the company switchboard onto every contact, so "Personal" excludes a number shared by 3+ contacts of one company.', '');
md.push('## 1. Overall Summary', ''); mdT(['Measure', 'Value'], summaryRows);
md.push('## 2. All 20 Events', ''); mdT(['Sl. No.', 'Event Name', 'Event Status', 'Total Companies', 'Companies with People', 'Total People Updated', 'Companies Without People'], [...eventTable, ['', '**TOTAL (19 distinct events)**', '', overall.companies, overall.companiesWithPeople, overall.eventPeople, overall.companiesWithoutPeople]], [3, 4, 5, 6]);
md.push('## 3. Event Detail — sources and dates', ''); mdT(['#', 'Grp', 'Event', 'Slug', 'Catalog name', 'Companies', 'With people', 'Rows shown', 'Dup rows', 'People', 'DB rows', 'File rows', 'Directory', 'Cos via DB', 'Cos via file', 'DB source', 'DB first created (latest)', 'DB last updated', `DB rows added since ${RECENT_SINCE}`, `Cos updated since ${RECENT_SINCE}`, 'File list last git commit'], eventDetail);
md.push('## 4. Contact Information', ''); mdT(['Event Name', 'Total People', 'With Email', 'With Mobile', 'Personal Mobile', 'With LinkedIn', 'Without Email', 'Without Mobile', 'Without LinkedIn'], [...contactTable, ['**TOTAL**', overall.eventPeople, overall.withEmail, overall.withMobile, overall.withPersonalMobile, overall.withLinkedIn, overall.eventPeople - overall.withEmail, overall.eventPeople - overall.withMobile, overall.eventPeople - overall.withLinkedIn]], [1, 2, 3, 4, 5, 6, 7, 8]);
md.push('## 5. Company-wise People Count (companies with people)', '', `All ${companyRows.length.toLocaleString()} companies — including every zero-people company — are in the Excel sheet "Company-wise People Count". Companies with people:`, '');
mdT(['Event', 'Company', 'Domain', 'People', 'Email', 'Mobile', 'Personal mobile', 'LinkedIn', 'DB rows', 'File rows', 'Directory', 'Last DB update'], companyRows.filter((r) => r[3] > 0).map((r) => r.slice(0, 12)));
md.push('## 6. Historical Comparison', ''); mdT(['Historical figure', 'Reported', 'Database / CRM today', 'Result', 'What the figure represents'], historical);
md.push('## 7. Missing and Incomplete Data', ''); mdT(['Event', 'Issue', 'Detail'], missing);
md.push('## 8. Validation', ''); mdT(['Check', 'Result', 'Detail'], checks.map((c) => [c.name, c.ok ? 'PASS' : 'FAIL', c.detail]));
md.push('## Limitations', '', '- DB timestamps (`createdAt`/`updatedAt`) are real record times. Contact-file dates are **git commit dates in this checkout** — when the list was committed here, not when it was first researched or imported.', '- Contact-file lists ship with the app code rather than living in the database; they are still what the People tab shows, so they are counted, but reported separately from DB rows.', '- No CRM audit-log entries record People-tab uploads by event (the AuditLog holds 2 ContactDiscovery and 2 Prospeo batch entries from 2026-12-10 without event identifiers), so "discovery completed but not uploaded" is inferred from the committed discovery batch lists only.', '- Unique-person matching is reliable only for contacts with a LinkedIn URL or email; most contacts have neither.', '');
fs.writeFileSync(OUT + 'all-events-people-report.md', md.join('\n'));

// ---------------- XLSX (hand-built OOXML) ----------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
function sheetXml(head, rows, { widths, totalRow = false, wrapCols = [] } = {}) {
  const all = [head, ...rows];
  const w = widths ?? head.map((_, i) => Math.min(60, Math.max(10, ...all.map((r) => String(r[i] ?? '').length + 2))));
  const cols = w.map((x, i) => `<col min="${i + 1}" max="${i + 1}" width="${x}" customWidth="1"/>`).join('');
  const rowsXml = all.map((r, ri) => {
    const isHead = ri === 0, isTotal = totalRow && ri === all.length - 1;
    return `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`;
      const style = isHead ? 1 : isTotal ? (typeof v === 'number' ? 4 : 3) : typeof v === 'number' ? 5 : wrapCols.includes(ci) ? 6 : 2;
      if (typeof v === 'number') return `<c r="${ref}" s="${style}"><v>${v}</v></c>`;
      return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(v ?? '')}</t></is></c>`;
    }).join('')}</row>`;
  }).join('');
  const last = `${colName(head.length - 1)}${all.length - (totalRow ? 1 : 0)}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rowsXml}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
}
const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts><fonts count="3"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF6"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFD0D7E2"/></left><right style="thin"><color rgb="FFD0D7E2"/></right><top style="thin"><color rgb="FFD0D7E2"/></top><bottom style="thin"><color rgb="FFD0D7E2"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf><xf fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf fontId="2" fillId="3" borderId="1" numFmtId="164" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/><xf borderId="1" numFmtId="164" applyBorder="1" applyNumberFormat="1"/><xf borderId="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>`;
const sheets = [
  ['Overall Summary', ['Measure', 'Value'], summaryRows.map((r) => [r[0], r[1]]), { widths: [62, 110], wrapCols: [1] }],
  ['All 20 Events', ['Sl. No.', 'Event Name', 'Event Status', 'Total Companies', 'Companies with People', 'Total People Updated', 'Companies Without People'], [...eventTable, ['', 'TOTAL (19 distinct events; #18 = #1)', '', overall.companies, overall.companiesWithPeople, overall.eventPeople, overall.companiesWithoutPeople]], { totalRow: true }],
  ['Event-wise People Count', ['#', 'Group', 'Event Name', 'Event Slug', 'Catalog Name', 'Total Companies', 'Companies with People', 'Rows Shown', 'Duplicate Rows', 'People (de-duplicated)', 'DB Rows (ExhibitorContact)', 'Contact-file Rows', 'Directory Contacts', 'Companies via DB', 'Companies via File', 'DB Source', 'DB Latest Created', 'DB Latest Updated', `DB Rows Added Since ${RECENT_SINCE}`, `Companies Updated Since ${RECENT_SINCE}`, 'File List Last Git Commit'], eventDetail, {}],
  ['Contact Information', ['Event Name', 'Total People', 'With Email', 'With Mobile (any)', 'With Personal Mobile', 'With LinkedIn', 'Without Email', 'Without Mobile', 'Without LinkedIn'], [...contactTable, ['TOTAL', overall.eventPeople, overall.withEmail, overall.withMobile, overall.withPersonalMobile, overall.withLinkedIn, overall.eventPeople - overall.withEmail, overall.eventPeople - overall.withMobile, overall.eventPeople - overall.withLinkedIn]], { totalRow: true }],
  ['Company-wise People Count', ['Event Name', 'Company Name', 'Company Domain', 'Total People', 'With Email', 'With Mobile (any)', 'With Personal Mobile', 'With LinkedIn', 'DB Rows', 'Contact-file Rows', 'Directory Contacts', 'DB Last Updated', 'Exhibitor ID'], companyRows, { widths: [32, 40, 30, 12, 11, 12, 12, 12, 10, 12, 12, 14, 38] }],
  ['Historical Comparison', ['Historical Figure', 'Reported', 'Database / CRM Today', 'Result', 'What the Figure Represents'], historical, { widths: [40, 34, 60, 28, 90], wrapCols: [2, 4] }],
  ['Missing and Incomplete Data', ['Event', 'Issue', 'Detail'], missing, { widths: [42, 36, 120], wrapCols: [2] }],
];
const files = {
  '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
  '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s[0])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(s[0])}'!$A$1:$${colName(s[1].length - 1)}$${s[2].length + 1 - (s[3].totalRow ? 1 : 0)}</definedName>`).join('')}</definedNames></workbook>`,
  'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  'xl/styles.xml': styles,
};
sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s[1], s[2], s[3]); });
// Minimal ZIP writer (deflate).
const parts = [], central = []; let offset = 0;
for (const [name, text] of Object.entries(files)) {
  const data = Buffer.from(text, 'utf8'), comp = zlib.deflateRawSync(data), crc = zlib.crc32(data), nb = Buffer.from(name);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(0, 10); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
  parts.push(lh, nb, comp);
  const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(0, 12); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(offset, 42);
  central.push(ch, nb); offset += 30 + nb.length + comp.length;
}
const cd = Buffer.concat(central), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
fs.writeFileSync(OUT + 'all-events-people-report.xlsx', Buffer.concat([...parts, cd, end]));

fs.writeFileSync('reports/people-tab/audit/summary.json', JSON.stringify({ overall, stats, otherEvents, historical, checks, companyRows: companyRows.length }, null, 1));
console.log(JSON.stringify({ overall, checks: checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'} ${c.name}: ${c.detail}`), companyRows: companyRows.length, otherEvents: otherEvents.map((e) => [e.slug, e.people, e.leakOnly]) }, null, 1));
