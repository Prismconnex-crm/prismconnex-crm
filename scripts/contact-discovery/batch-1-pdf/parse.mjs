// Rebuild the PDF's tables from positioned text (items.json from dump-items.mjs) → contacts.json + general-emails.json.
// Rows start at the serial number; a wrapped cell's continuation lines are joined to the cell in the same column.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/batch-1-pdf';
const items = JSON.parse(fs.readFileSync(`${dir}/items.json`, 'utf8'));
const EMP = [['company', 57], ['name', 143.6], ['title', 229.9], ['email', 331.9], ['linkedin', 453.5], ['phone', 551.6], ['country', 616.7], ['source', 667.7]];
const GEN = [['company', 63], ['email', 299], ['source', 518.6]];
const colOf = (cols, x) => { let c = null; for (const [k, x0] of cols) if (x >= x0 - 2) c = k; return c; };
const join = (k, parts) => parts.reduce((a, b) => {
  if (!a) return b;
  if (/^(email|linkedin|source|phone)$/.test(k) || /-$/.test(a)) return a + b; // URLs, emails, numbers and hyphenated words wrap mid-token
  return `${a} ${b}`;
}, '');
const employees = [], general = [];
let event = null, section = null, group = null;
for (let p = 1; p <= Math.max(...items.map((i) => i.p)); p++) {
  const page = items.filter((i) => i.p === p && i.y > 25).sort((a, b) => b.y - a.y || a.x - b.x);
  // Row anchors: serial numbers in the "#" column.
  const marks = [];
  for (const it of page) {
    const ev = it.s.match(/^Event (\d): (.+)$/);
    if (ev && it.x < 30) marks.push({ y: it.y, kind: 'event', event: ev[2].trim() });
    else if (it.s === '#') marks.push({ y: it.y, kind: 'header', section: page.some((o) => o.y === it.y && o.s === 'General email') ? 'general' : 'employees' });
    else if (/^\d+$/.test(it.s) && it.x > 34 && it.x < 56) marks.push({ y: it.y, kind: 'row', n: Number(it.s) });
    else if (it.x > 31 && it.x < 33 && /^\S/.test(it.s) && !/^#$/.test(it.s) && page.some((o) => o.y === it.y && /^— \d+ contacts?/.test(o.s))) marks.push({ y: it.y, kind: 'group', group: it.s });
  }
  marks.sort((a, b) => b.y - a.y);
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    if (m.kind === 'event') { event = m.event; continue; }
    if (m.kind === 'header') { section = m.section; continue; }
    if (m.kind === 'group') { group = m.group; continue; }
    const lowY = marks[i + 1]?.y ?? 25;
    const cols = section === 'general' ? GEN : EMP;
    const cells = {};
    for (const it of page) {
      if (it.y > m.y + 1 || it.y <= lowY + 1) continue;
      if (it.x < 56 && /^\d+$/.test(it.s)) continue;
      const k = colOf(cols, it.x);
      if (!k) continue;
      (cells[k] ??= []).push(it.s.trim());
    }
    const row = { n: m.n, event, page: p };
    for (const [k] of cols) {
      const v = join(k, cells[k] ?? []);
      row[k] = !v || /^Not Available$/i.test(v) ? null : v;
    }
    if (section === 'general') general.push(row); else employees.push({ ...row, group });
  }
}
fs.writeFileSync(`${dir}/contacts.json`, JSON.stringify(employees, null, 1));
fs.writeFileSync(`${dir}/general-emails.json`, JSON.stringify(general, null, 1));
const by = {};
for (const e of employees) { by[e.event] ??= { contacts: 0, withEmail: 0, companies: new Set() }; by[e.event].contacts++; if (e.email) by[e.event].withEmail++; by[e.event].companies.add(e.company); }
for (const [k, v] of Object.entries(by)) console.log(k, v.contacts, 'email', v.withEmail, 'companies', v.companies.size);
const ns = employees.map((e) => e.n);
console.log('employees', employees.length, 'serials ok', ns.every((n, i) => n === i + 1), 'general', general.length, 'serials ok', general.every((g, i) => g.n === i + 1));
console.log('company≠group', employees.filter((e) => e.company !== e.group).map((e) => `${e.n}:${e.company}/${e.group}`).slice(0, 20));
