// AAOS master report: one row per exhibitor (all 363) from progress.json (discovery + upload), completion-progress.json
// (mobile / company LinkedIn) and found-websites.json. Writes CSV + markdown; prints the totals.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const prog = JSON.parse(fs.readFileSync(`${dir}/progress.json`, 'utf8'));
const comp = fs.existsSync(`${dir}/completion-progress.json`) ? JSON.parse(fs.readFileSync(`${dir}/completion-progress.json`, 'utf8')) : {};
const plan = fs.existsSync(`${dir}/completion-plan.json`) ? JSON.parse(fs.readFileSync(`${dir}/completion-plan.json`, 'utf8')) : {};
const found = JSON.parse(fs.readFileSync(`${dir}/found-websites.json`, 'utf8'));
const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const sorted = [...inv].sort((a, b) => a.companyName.toLowerCase().localeCompare(b.companyName.toLowerCase()));
const rows = sorted.map((r, i) => {
  const p = prog[r.id];
  const c = comp[r.id] ?? {};
  const pl = plan[r.id] ?? {};
  const fw = found[r.id];
  const website = r.websiteUrl ?? (fw?.website ? `${fw.website} (found)` : fw?.how?.startsWith('AAOS-run') ? 'AAOS-run area (no website)' : 'Not found');
  const found_ = p.contacts.length;
  const up = p.contacts.filter((x) => x.uploadStatus === 'Inserted').length;
  const status = found_ ? (up === found_ ? 'Completed' : 'Partly uploaded') : fw?.how?.startsWith('AAOS-run') ? 'Completed – AAOS-run area, no company staff' : 'Completed – No Contacts Found';
  return [i + 1, r.companyName, website, found_, up, c.mobileFilled ?? 0, pl.phone ?? '', (c.linkedInFilled ?? 0) + (c.exhibitorLinkedInUpdated ? ' (+record)' : ''), pl.companyLinkedInUrl ?? r.companyLinkedInUrl ?? '', status];
});
const head = ['Sl.No', 'Exhibitor Name', 'Website', 'People Found', 'People Uploaded', 'Mobile Numbers Filled', 'Company Number Used', 'Company LinkedIn Filled', 'Company LinkedIn', 'Status'];
fs.writeFileSync(`${dir}/aaos-master-report.csv`, '﻿' + [head, ...rows].map((r) => r.map(q).join(',')).join('\n'));
const md = ['| Sl.No | Exhibitor Name | Website | People Found | Uploaded | Mobile Filled | Company LinkedIn Filled | Status |', '|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${[r[0], r[1], r[2], r[3], r[4], r[5], r[7], r[9]].map((x) => String(x).replace(/\|/g, '/')).join(' | ')} |`)].join('\n');
fs.writeFileSync(`${dir}/aaos-master-report.md`, md);
const contacts = sorted.flatMap((r) => prog[r.id].contacts.map((c) => [r.companyName, c.fullName, c.jobTitle, c.email, plan[r.id]?.phone ?? '', c.personLinkedInUrl, plan[r.id]?.companyLinkedInUrl ?? c.companyLinkedInUrl, c.country, c.sourceUrl, c.uploadStatus, c.rowId]));
fs.writeFileSync(`${dir}/aaos-contacts.csv`, '﻿' + [['Exhibitor', 'Full Name', 'Job Title', 'Email', 'Mobile (company number, shared)', 'Contact LinkedIn', 'Company LinkedIn', 'Country', 'Source URL', 'Upload Status', 'ExhibitorContact id'], ...contacts].map((r) => r.map(q).join(',')).join('\n'));
console.log({
  exhibitors: rows.length, withContacts: rows.filter((r) => r[3]).length, people: rows.reduce((s, r) => s + r[3], 0), uploaded: rows.reduce((s, r) => s + r[4], 0),
  mobileFilled: rows.reduce((s, r) => s + r[5], 0), withWebsiteOnRecord: inv.filter((r) => r.websiteUrl).length,
  websitesFound: Object.values(found).filter((f) => f.website).length, aaosAreas: Object.values(found).filter((f) => f.how?.startsWith('AAOS-run')).length,
});
