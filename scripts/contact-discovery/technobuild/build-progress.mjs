// findings.json (+ research notes) → progress.json for all 60 exhibitors, via record.mjs's merge.
// Names are published in Cyrillic; fullName is a plain Latin transliteration (nameRu keeps the original).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const dir = 'reports/contact-discovery/technobuild';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const findings = JSON.parse(fs.readFileSync(`${dir}/findings.json`, 'utf8'));
const scan = JSON.parse(fs.readFileSync(`${dir}/site-scan.json`, 'utf8'));
const MAP = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya' };
export const translit = (s) => s.replace(/ий\b/g, 'iy').replace(/ый\b/g, 'iy').split('').map((ch) => { const l = ch.toLowerCase(); if (!(l in MAP)) return ch; const t = MAP[l]; return ch === l ? t : t.charAt(0).toUpperCase() + t.slice(1); }).join('').replace(/iy\b/g, 'iy');
const S = (src) => src.startsWith('S:') ? `https://forum-100.ru/spikery/${src.slice(2)}/` : src;
const NOTES = {
  'Karelia Garden': 'Forum profile names the founder only as "Nikolai Viktorovich" (no surname) — not a verifiable full name, not imported. No website found.',
  'DANA': 'No website on record; forum profile gives only info@dana96.ru / phone; no named staff found in public sources.',
  'IDEA DESIGN': 'No website on record; forum profile gives only an address; no named staff found.',
  'Acoustic Groups': 'acoustic.ru TLS certificate could not be verified (not bypassed); web search found no named management.',
  'Komsomolskaya Pravda': 'ural.kp.ru has no imprint/leadership names; public search results only dated (2018-2022) mentions — not used.',
};
const updates = [];
for (const r of inv) {
  const people = findings[r.companyName] ?? [];
  const contacts = people.map((p) => ({
    fullName: p.latin ?? translit(p.nameRu),
    nameRu: p.nameRu,
    jobTitle: p.title,
    jobTitleRu: p.titleRu,
    companyName: r.companyName,
    email: p.email ?? null,
    mobile: null,
    personLinkedInUrl: null,
    companyLinkedInUrl: r.companyLinkedInUrl ?? null,
    country: p.country ?? 'Russia',
    sourceUrl: S(p.source),
    alsoSeen: p.also ? (p.also.startsWith('S:') ? S(p.also) : p.also) : null,
  }));
  const sc = scan[r.id];
  const sources = [r.sourceDetailUrl?.replace('forum-100.com', 'forum-100.ru'), 'https://forum-100.ru/spikery/', ...(sc?.pages ?? [])].filter(Boolean);
  const failed = sc && sc.pages.length === 0;
  updates.push({
    exhibitorId: r.id,
    status: contacts.length ? 'Completed' : 'Completed – No Contacts Found',
    contacts,
    sources,
    notes: NOTES[r.companyName] ?? (contacts.length ? null : `${r.websiteUrl ? `Website scanned (${sc?.pages.length ?? 0} pages${failed ? ', homepage unreachable: ' + sc.errors[0] : ''})` : 'No website on record'}; forum speaker directory and web search found no named staff.`),
    websiteError: failed ? sc.errors[0] : null,
  });
}
fs.writeFileSync(`${dir}/updates.tmp.json`, JSON.stringify(updates));
console.log(execFileSync('node', ['scripts/contact-discovery/technobuild/record.mjs', `${dir}/updates.tmp.json`]).toString());
fs.unlinkSync(`${dir}/updates.tmp.json`);
const missing = Object.keys(findings).filter((k) => !k.startsWith('_') && !inv.some((r) => r.companyName === k));
console.log('findings keys not matching an exhibitor:', missing);
