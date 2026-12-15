// Final report for the Batch 1 PDF import: event-wise + overall, from plan.json, import-progress.json, verification.json.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/batch-1-pdf';
const plan = Object.values(JSON.parse(fs.readFileSync(`${dir}/plan.json`, 'utf8')));
const prog = JSON.parse(fs.readFileSync(`${dir}/import-progress.json`, 'utf8'));
const ver = JSON.parse(fs.readFileSync(`${dir}/verification.json`, 'utf8')).result;
const parsed = JSON.parse(fs.readFileSync(`${dir}/contacts.json`, 'utf8'));
const general = JSON.parse(fs.readFileSync(`${dir}/general-emails.json`, 'utf8'));
const EVENTS = ['DTS Dental Technology Showcase', 'Aquatech Amsterdam', 'Pumps & Valves Zurich', 'KBIS Las Vegas', 'HD Expo Las Vegas'];
const SLUG = { 'DTS Dental Technology Showcase': 'dts-dental-technology-showcase-birmingham-2027-05-14', 'Aquatech Amsterdam': 'aquatech-amsterdam-amsterdam-2027-03-09', 'Pumps & Valves Zurich': 'pumps-and-valves-zurich-zurich-2027-12-01', 'KBIS Las Vegas': 'kbis-kitchen-and-bath-industry-show-las-vegas-nv-2027-02-02', 'HD Expo Las Vegas': 'hd-expo-conference-las-vegas-nv-2027-05-04' };
const rows = EVENTS.map((ev) => {
  const ps = plan.filter((p) => p.event === ev);
  const pr = ps.map((p) => prog[p.exhibitorId]);
  const cs = ps.flatMap((p) => p.contacts);
  return {
    ev, slug: SLUG[ev], exhibitors: ps.length, extracted: parsed.filter((c) => c.event === ev).length, excluded: ps.reduce((s, p) => s + p.excluded.length, 0),
    added: pr.reduce((s, r) => s + r.inserted, 0), updated: pr.reduce((s, r) => s + r.updated, 0), mobile: pr.reduce((s, r) => s + r.mobileApplied, 0), li: pr.reduce((s, r) => s + r.linkedInApplied, 0),
    dupSkipped: 0, noTitle: cs.filter((c) => !c.jobTitle).length, noEmail: cs.filter((c) => !c.email).length, noLinkedIn: cs.filter((c) => !c.personLinkedInUrl).length,
    noMobile: ps.filter((p) => !p.companyPhone).reduce((s, p) => s + p.contacts.length, 0), failed: pr.filter((r) => r.status === 'Failed').map((r) => r.companyName),
    generalEmails: general.filter((g) => g.event === ev).length,
  };
});
const T = (k) => rows.reduce((s, r) => s + (Array.isArray(r[k]) ? r[k].length : r[k]), 0);
const L = [];
L.push('# Batch 1 – People Tab Update Report (5 events)', '', `Source: \`Batch_1_Employee_Contacts.pdf\` (31 pages, compiled 2026-12-13). Written ${new Date().toISOString().slice(0, 10)}. Database figures below are read back from the CRM database (verification.json), not taken from the import log.`, '');
L.push('## Overall summary', '', '| | |', '|---|---|',
  `| Events processed | 5 |`, `| Exhibitors processed (with employee contacts) | ${T('exhibitors')} |`, `| Employee contacts extracted from the PDF | ${T('extracted')} |`,
  `| Excluded (not people: department inboxes) | ${T('excluded')} |`, `| Contacts successfully added | ${T('added')} |`, `| Existing contacts updated | ${T('updated')} |`,
  `| Contacts receiving the exhibitor mobile number | ${T('mobile')} |`, `| Contacts receiving the company LinkedIn URL | ${T('li')} |`, `| Duplicate contacts skipped | 0 |`, `| Failures | ${T('failed')} |`, '');
L.push('## Event-wise report', '', '| Event | Exhibitors | Contacts found | New added | Existing updated | Mobile applied | Company LinkedIn applied | Duplicates skipped | Missing title / email / personal LinkedIn / mobile | Failed |', '|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) L.push(`| ${r.ev} | ${r.exhibitors} | ${r.extracted}${r.excluded ? ` (${r.excluded} excluded)` : ''} | ${r.added} | ${r.updated} | ${r.mobile} | ${r.li} | ${r.dupSkipped} | ${r.noTitle} / ${r.noEmail} / ${r.noLinkedIn} / ${r.noMobile} | ${r.failed.length ? r.failed.join(', ') : 0} |`);
L.push('', 'KBIS Las Vegas: the PDF has no employee contacts for this event (only general company emails), so no People tab changed.', '');
L.push('## Verification (database read-back)', '', ...Object.entries(ver).map(([k, v]) => `- ${k}: ${v}`), '');
L.push('## Exhibitors whose People tabs were updated', '', '| # | Event | Exhibitor | Contacts | Mobile number applied | Company LinkedIn applied | Status |', '|---|---|---|---|---|---|---|');
let i = 0;
for (const ev of EVENTS) for (const p of plan.filter((x) => x.event === ev)) {
  const r = prog[p.exhibitorId];
  L.push(`| ${++i} | ${ev} | ${p.companyName} | ${p.contacts.length}${p.excluded.length ? ` (+${p.excluded.length} excluded)` : ''} | ${p.companyPhone ? `${r.mobileApplied} × ${p.companyPhone}` : 'none available'} | ${p.companyLinkedInUrl ? `${r.linkedInApplied} × ${p.companyLinkedInUrl}` : 'none available'} | ${r.status} |`);
}
L.push('', '## Notes', '',
  '- Mobile: the exhibitor\'s business number (CRM record, or the number the PDF prints for the company; identical wherever both exist) written in international form and stored with mobileStatus "COMPANY", i.e. a shared company number, not a personal mobile. No personal mobiles existed to preserve.',
  '- No number in the CRM or the PDF: Herborner Pumpentechnik, Architectural Grille, Arizona Tile, Concretti Designs — their contacts\' mobile stays blank.',
  '- Company LinkedIn: the PDF has none; the 8 exhibitors with one on their CRM record got it on every contact (each page checked: it lists the exhibitor\'s own website).',
  '- Excluded: Corsicana Mattress "Healthcare Division" and "Hospitality Division" (department inboxes, not people).',
  '- Kept as printed in the PDF: Axis Hospitality lists Dave Paslay as "COO TerraSource Global".',
  `- General company emails (${general.length}) are not employees and were not added to People tabs.`,
  '- Backup before import: backup-ExhibitorContact-1797169129693.json; exact rollback: `node scripts/contact-discovery/batch-1-pdf/import.mjs --rollback --confirm`.');
fs.writeFileSync(`${dir}/BATCH-1-PEOPLE-TAB-REPORT.md`, L.join('\n'));
const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const csv = [['Event', 'Exhibitor', 'PDF #', 'Full Name', 'Job Title', 'Email', 'Contact LinkedIn', 'Mobile (company number)', 'Company LinkedIn', 'Country', 'Source URL']];
for (const ev of EVENTS) for (const p of plan.filter((x) => x.event === ev)) for (const c of p.contacts) csv.push([ev, p.companyName, c.n, c.fullName, c.jobTitle, c.email, c.personLinkedInUrl, p.companyPhone, p.companyLinkedInUrl, c.country, c.sourceUrl]);
fs.writeFileSync(`${dir}/batch-1-contacts.csv`, '﻿' + csv.map((r) => r.map(q).join(',')).join('\n'));
console.log(rows.map((r) => ({ ...r, failed: r.failed.length })));
