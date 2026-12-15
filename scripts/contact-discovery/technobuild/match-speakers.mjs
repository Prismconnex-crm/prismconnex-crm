// Match the forum's public speaker directory (forum-100.com/spikery/) against the TECHNOBUILD exhibitors.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const html = fs.readFileSync(`${dir}/forum-speakers-en.html`, 'utf8');
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const speakers = [...html.matchAll(/data-years="([^"]*)"[\s\S]*?speakers-item-title"><a href="([^"]+)">([^<]+)<\/a><\/div><div class="speakers-item-job">([^<]*)</g)].map((m) => ({ years: m[1], url: 'https://forum-100.com' + m[2], name: m[3].trim(), org: m[4].replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim() }));
console.log('speakers', speakers.length);
const norm = (s) => s.toLowerCase().replace(/&quot;|["«»'.,()|]/g, ' ').replace(/\b(llc|jsc|pjsc|ooo|company|development company|group|gk|nw|sk|ltd|trading house|interior design)\b/g, ' ').replace(/\s+/g, ' ').trim();
const extra = { 'Lingonberry': ['brusnika'], 'Ephesus': ['efes'], 'AVOC': ['abok', 'avok'], 'UMMC-Developer': ['ummc-developer', 'ugmk'], 'Komsomolskaya Pravda': ['komsomolskaya pravda'], 'INICIAL': ['inicial', 'uspc'], 'AVIX': ['avix', 'aviks'], 'Atomstroyexport': ['atomstroyexport', 'ase'], 'divan.ru': ['divan'], 'Sinara-Development': ['sinara'], 'Unistroy': ['unistroy'], 'STRANA DEVELOPMENT': ['strana'], 'KORTROS': ['kortros'], 'Praktika': ['praktika'] };
const hits = [];
for (const r of inv) {
  const keys = [norm(r.companyName), ...(extra[r.companyName] ?? [])].filter((k) => k.length >= 3);
  for (const s of speakers) {
    const o = ' ' + norm(s.org) + ' ';
    if (keys.some((k) => o.includes(' ' + k + ' ') || (k.length > 5 && o.includes(k)))) hits.push({ exhibitorId: r.id, company: r.companyName, ...s });
  }
}
const uniq = [...new Map(hits.map((h) => [h.exhibitorId + h.url, h])).values()];
fs.writeFileSync(`${dir}/speaker-matches.json`, JSON.stringify(uniq, null, 1));
for (const h of uniq) console.log(`${h.company} | ${h.name} | ${h.org} | ${h.years} | ${h.url}`);
console.log(uniq.length);
