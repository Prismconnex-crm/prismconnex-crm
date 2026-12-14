// Decide, per TECHNOBUILD exhibitor, the official company phone and the verified Company LinkedIn URL, with evidence.
// Writes reports/contact-discovery/technobuild/completion-plan.json (read by complete.ts).
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const phones = JSON.parse(fs.readFileSync(`${dir}/site-phones.json`, 'utf8'));
const li = JSON.parse(fs.readFileSync(`${dir}/linkedin-results.json`, 'utf8'));
const digits = (s) => s.replace(/\D/g, '').replace(/^8(?=\d{10}$)/, '7');
const fmt = (d) => (d.length === 11 && d.startsWith('7') ? `+7 ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : `+${d}`);

// Exhibitor's own website overrides/supplies the number where the directory has none or a broken one.
const SITE_PHONE = {
  'AVM Technology': { phone: '+7 4722 21-94-02', source: 'https://avm-t.ru/ (homepage: +7-4722-21-94-02, Belgorod); directory shows the same digits mis-entered as +47 22 21 94 02' },
  FRONTON: { phone: '+7 800 550-74-90', source: 'http://www.fasadfronton.ru/ (tel: 8-800-550-74-90); directory shows the same digits mistyped as +7 (880) 5507490' },
  Unistroy: { phone: '+7 843 295-53-83', source: 'https://unistroy.ru/contacts (main number, Kazan HQ); no number in the event directory' },
};
// Same digits as the directory, written with the city's real area code.
const FORMAT = { RAZUM: '+7 8512 20-04-20' };
// LinkedIn pages accepted after manual review although the listed website is not the exact domain on record.
const LI_ACCEPT = {
  KORTROS: { url: 'https://www.linkedin.com/company/kortros', why: 'LinkedIn page lists https://en.kortros.ru — KORTROS\'s own English subdomain' },
  Unistroy: { url: 'https://www.linkedin.com/company/unistroy', why: 'LinkedIn page lists https://unistroyrf.ru/, which serves the same Unistroy (Kazan) site that unistroy.ru links to' },
};

const plan = {};
for (const r of inv) {
  let phone = null, phoneSource = null;
  if (SITE_PHONE[r.companyName]) ({ phone, source: phoneSource } = SITE_PHONE[r.companyName]);
  else if (r.phone) {
    const d = digits(r.phone);
    const onSite = phones[r.id]?.numbers?.[d];
    phone = FORMAT[r.companyName] ?? fmt(d);
    phoneSource = `Official event exhibitor directory (${r.sourceDetailUrl})` + (onSite ? `; also published on the company website (${onSite[0].replace(/^\w+: /, '')})` : '');
  }
  const v = li[r.id]?.verified ? { url: li[r.id].verified.replace(/\/$/, ''), why: `LinkedIn page lists ${li[r.id].checked.find((c) => c.verified)?.website}` } : LI_ACCEPT[r.companyName] ?? null;
  plan[r.id] = {
    exhibitorId: r.id, companyName: r.companyName, website: r.websiteUrl,
    phone, phoneSource: phoneSource ?? 'No official number found (no directory number; no reachable official website)',
    companyLinkedInUrl: v?.url ?? null,
    linkedInEvidence: v?.why ?? `Not verified (checked: ${(li[r.id]?.checked ?? []).map((c) => `${c.slug}→${c.status === 200 ? c.website ?? 'no website' : c.status}`).join('; ')})`,
    existingCompanyLinkedInUrl: r.companyLinkedInUrl ?? null,
  };
}
fs.writeFileSync(`${dir}/completion-plan.json`, JSON.stringify(plan, null, 1));
const all = Object.values(plan);
console.log({ withPhone: all.filter((p) => p.phone).length, withLinkedIn: all.filter((p) => p.companyLinkedInUrl).length });
for (const p of all) console.log(`${p.companyName.slice(0, 30)} | ${p.phone ?? '-'} | ${p.companyLinkedInUrl ?? '-'}`);
