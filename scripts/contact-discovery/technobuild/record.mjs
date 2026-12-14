// Resumable research progress for 100+ TECHNOBUILD: merge one or more exhibitor results into progress.json.
//   node record.mjs <file.json>   file = [{ exhibitorId, status, contacts:[...], sources:[...], notes }]
//   node record.mjs --status      print per-status counts and pending exhibitors
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const progressPath = `${dir}/progress.json`;
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const progress = fs.existsSync(progressPath) ? JSON.parse(fs.readFileSync(progressPath, 'utf8')) : {};
for (const r of inv) progress[r.id] ??= { exhibitorId: r.id, companyId: r.companyId, companyName: r.companyName, website: r.websiteUrl, status: 'Pending', contacts: [], sources: [], notes: null, updatedAt: null };
if (process.argv[2] && process.argv[2] !== '--status') {
  for (const u of JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))) {
    const p = progress[u.exhibitorId];
    if (!p) throw new Error(`unknown exhibitor ${u.exhibitorId}`);
    // Never lose a contact: merge by LinkedIn / email / name.
    const key = (c) => c.personLinkedInUrl || c.email || c.fullName.toLowerCase();
    const contacts = new Map(p.contacts.map((c) => [key(c), c]));
    for (const c of u.contacts ?? []) contacts.set(key(c), { ...contacts.get(key(c)), ...c });
    Object.assign(p, { status: u.status, notes: u.notes ?? p.notes, sources: Array.from(new Set([...p.sources, ...(u.sources ?? [])])), contacts: [...contacts.values()], updatedAt: new Date().toISOString() });
    p.contactCount = p.contacts.length;
  }
  fs.writeFileSync(progressPath + '.tmp', JSON.stringify(progress, null, 1));
  fs.renameSync(progressPath + '.tmp', progressPath);
}
const all = Object.values(progress);
const by = {};
all.forEach((p) => (by[p.status] = (by[p.status] || 0) + 1));
console.log(by, 'contacts:', all.reduce((a, p) => a + p.contacts.length, 0));
if (process.argv[2] === '--status') all.filter((p) => p.status === 'Pending').forEach((p) => console.log(p.exhibitorId, p.companyName));
