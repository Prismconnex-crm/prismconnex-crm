// Read-only: check candidate LinkedIn company pages (public guest view) for every TECHNOBUILD exhibitor.
// A page is VERIFIED only when the website it lists is the exhibitor's own domain (or the exhibitor's site links to it).
// Resumable cache in linkedin-check.json; 2.5 s between requests.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const scan = JSON.parse(fs.readFileSync(`${dir}/site-scan.json`, 'utf8'));
const cachePath = `${dir}/linkedin-check.json`;
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
const extra = JSON.parse(process.argv[2] ?? '{}'); // { companyName: [slug, …] } extra candidates
const OWN = { 'KENGURU PRO': 'kenguru.pro', 'Parity Development': null, AVIX: null, DANA: 'dana96.ru' };
const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; } };
const slugify = (s) => s.toLowerCase().replace(/["«»|.]/g, ' ').replace(/\b(llc|ltd|company|interior design|trading house|of the ministry.*)\b/g, ' ').trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
async function page(slug) {
  if (cache[slug]) return cache[slug];
  await new Promise((z) => setTimeout(z, 2500));
  try {
    const r = await fetch(`https://www.linkedin.com/company/${slug}/`, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'accept-language': 'en' }, signal: AbortSignal.timeout(20000) });
    const h = await r.text();
    const website = (h.match(/about_website[\s\S]{0,400}?href="([^"]+)"/) || [])[1];
    let site = website ? decode(website) : null;
    const m = site && site.match(/[?&]url=([^&]+)/);
    if (m) site = decodeURIComponent(m[1]);
    cache[slug] = { slug, status: r.status, title: (h.match(/<title>([^<]*)/) || [])[1] ?? null, website: site, location: decode((h.match(/"addressLocality":"([^"]*)"/) || [])[1] ?? '') || null };
  } catch (e) { cache[slug] = { slug, error: e.message }; }
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 1));
  return cache[slug];
}
const results = {};
for (const r of inv) {
  const own = r.companyName in OWN ? OWN[r.companyName] : host(r.websiteUrl);
  const linked = (scan[r.id]?.linkedin ?? []).filter((l) => /\/company\//.test(l)).map((l) => l.split('/company/')[1].replace(/\/.*/, ''));
  const base = own ? own.split('.')[0] : null;
  const cands = [...new Set([...linked, ...(extra[r.companyName] ?? []), slugify(r.companyName), base && /^[a-z0-9-]+$/.test(base) ? base : null].filter(Boolean))];
  results[r.id] = { company: r.companyName, own, checked: [] };
  for (const c of cands) {
    const p = await page(c);
    const ok = p.status === 200 && ((own && host(p.website ?? '') === own) || linked.includes(c));
    results[r.id].checked.push({ ...p, verified: !!ok, linkedFromOwnSite: linked.includes(c) });
    if (ok) { results[r.id].verified = `https://www.linkedin.com/company/${c}/`; break; }
  }
  const best = results[r.id];
  console.log(`${r.companyName.slice(0, 30)} | own ${own} | ${best.verified ?? 'NOT VERIFIED'} | ${best.checked.map((p) => `${p.slug}:${p.status ?? 'err'}:${p.website ?? '-'}`).join(' ; ')}`);
}
fs.writeFileSync(`${dir}/linkedin-results.json`, JSON.stringify(results, null, 1));
