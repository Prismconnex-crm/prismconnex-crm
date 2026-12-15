// findings.json (reviewed people, keyed by exhibitor id) + scan results → progress.json for all AAOS exhibitors,
// merged through record.mjs (never loses a saved contact). Re-runnable.
//   findings.json: { "<exhibitorId>": { "country": "United States", "people": [ { "name", "title", "source", "email"?, "linkedin"?, "country"? } ] }, ... }
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const dir = 'reports/contact-discovery/aaos';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const findings = JSON.parse(fs.readFileSync(`${dir}/findings.json`, 'utf8'));
const scan = fs.existsSync(`${dir}/people-scan.json`) ? JSON.parse(fs.readFileSync(`${dir}/people-scan.json`, 'utf8')) : {};
const found = fs.existsSync(`${dir}/found-websites.json`) ? JSON.parse(fs.readFileSync(`${dir}/found-websites.json`, 'utf8')) : {};
const notes = fs.existsSync(`${dir}/research-notes.json`) ? JSON.parse(fs.readFileSync(`${dir}/research-notes.json`, 'utf8')) : {};
const updates = [];
for (const r of inv) {
  const f = findings[r.id];
  const sc = scan[r.id];
  const fw = found[r.id];
  const contacts = (f?.people ?? []).map((p) => ({
    fullName: p.name, jobTitle: p.title, companyName: r.companyName, email: p.email ?? null, mobile: null,
    personLinkedInUrl: p.linkedin ?? null, companyLinkedInUrl: r.companyLinkedInUrl ?? null,
    country: p.country ?? f.country ?? r.country ?? null, sourceUrl: p.source,
  }));
  const site = r.websiteUrl ?? fw?.website ?? null;
  const researched = !!(sc || fw || notes[r.id] || f);
  const status = contacts.length ? 'Completed' : researched ? 'Completed – No Contacts Found' : 'Pending';
  const note = notes[r.id] ?? (fw && !r.websiteUrl ? `No website on record; ${fw.website ? `official site found: ${fw.website} (${fw.how})` : fw.how}` : null)
    ?? (sc ? (sc.pages.length ? `Website scanned (${sc.pages.length} pages)` : `Website unreachable: ${sc.errors[0]}`) : null);
  updates.push({ exhibitorId: r.id, status, contacts, sources: [site, ...(sc?.pages ?? [])].filter(Boolean), notes: contacts.length ? note : `${note ?? ''}${note ? '; ' : ''}no verifiable named staff found` });
}
fs.writeFileSync(`${dir}/updates.tmp.json`, JSON.stringify(updates));
console.log(execFileSync('node', ['scripts/contact-discovery/aaos/record.mjs', `${dir}/updates.tmp.json`]).toString());
fs.unlinkSync(`${dir}/updates.tmp.json`);
const unknown = Object.keys(findings).filter((k) => !inv.some((r) => r.id === k));
if (unknown.length) console.log('findings ids not in inventory:', unknown);
