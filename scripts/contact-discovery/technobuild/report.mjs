// Company-by-company report (CSV + markdown) from progress.json after import.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const p = Object.values(JSON.parse(fs.readFileSync(`${dir}/progress.json`, 'utf8'))).sort((a, b) => a.companyName.toLowerCase().localeCompare(b.companyName.toLowerCase()));
const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const rows = p.map((e, i) => {
  const up = e.contacts.filter((c) => c.uploadStatus === 'Inserted').length;
  return [i + 1, e.companyName, e.website ?? 'No website on record', e.contacts.length, up, e.contacts.length ? (up === e.contacts.length ? 'Completed – People tab updated' : 'Partly uploaded') : 'Completed – No Contacts Found', e.notes ?? ''];
});
fs.writeFileSync(`${dir}/technobuild-people-tab-report.csv`, '﻿' + [['Sl.No', 'Exhibitor Name', 'Website', 'People Found', 'New People Uploaded', 'Status', 'Notes'], ...rows].map((r) => r.map(q).join(',')).join('\n'));
const contacts = p.flatMap((e) => e.contacts.map((c) => [e.companyName, c.fullName, c.nameRu, c.jobTitle, c.jobTitleRu, c.email, c.mobile, c.personLinkedInUrl, c.companyLinkedInUrl, c.country, c.sourceUrl, c.uploadStatus, c.rowId]));
fs.writeFileSync(`${dir}/technobuild-contacts.csv`, '﻿' + [['Exhibitor', 'Full Name', 'Name (original)', 'Job Title', 'Job Title (original)', 'Email', 'Mobile', 'Contact LinkedIn', 'Company LinkedIn', 'Country', 'Source URL', 'Upload Status', 'ExhibitorContact id'], ...contacts].map((r) => r.map(q).join(',')).join('\n'));
const md = ['| Sl.No | Exhibitor Name | Website | People Found | New People Uploaded | Status |', '|---|---|---|---|---|---|', ...rows.map((r) => `| ${r.slice(0, 6).map((x) => String(x).replace(/\|/g, '/')).join(' | ')} |`)].join('\n');
fs.writeFileSync(`${dir}/technobuild-people-tab-report.md`, md);
console.log(md);
const all = p.flatMap((e) => e.contacts);
console.log({ withContacts: p.filter((e) => e.contacts.length).length, none: p.filter((e) => !e.contacts.length).length, people: all.length, emails: all.filter((c) => c.email).length, inserted: all.filter((c) => c.uploadStatus === 'Inserted').length, siteUnreachable: p.filter((e) => e.websiteError).map((e) => e.companyName) });
