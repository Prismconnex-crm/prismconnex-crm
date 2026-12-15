// Read-only: collect the phone numbers each TECHNOBUILD exhibitor publishes on its own website (homepage + contact
// pages, tel: links and printed numbers), to cross-check the event directory's number. Resumable cache; polite delays.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const extraSites = JSON.parse(process.argv[2] ?? '{}'); // { exhibitorId: url } for exhibitors without a website on record
const outPath = `${dir}/site-phones.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const digits = (s) => s.replace(/\D/g, '').replace(/^8(?=\d{10}$)/, '7');
async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; research)', 'accept-language': 'ru,en' }, signal: AbortSignal.timeout(15000) });
    return r.ok ? { url: r.url, html: await r.text() } : null;
  } catch { return null; }
}
for (const r of inv) {
  const site = r.websiteUrl ?? extraSites[r.id];
  if (!site || out[r.id]) continue;
  const base = new URL(/[^\x00-\x7f]/.test(site) ? new URL(site).href : site);
  const pages = [];
  const home = await get(base.href);
  if (home) pages.push(home);
  const links = new Set();
  if (home) for (const m of home.html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    try { const u = new URL(m[1], home.url); if (u.hostname === new URL(home.url).hostname && /kontakt|contact|svyaz/i.test(u.pathname)) links.add(u.href); } catch {}
  }
  for (const p of ['/contacts/', '/kontakty/']) links.add(new URL(p, home?.url ?? base.href).href);
  for (const u of [...links].slice(0, 3)) { await new Promise((z) => setTimeout(z, 800)); const p = await get(u); if (p) pages.push(p); }
  const found = {};
  for (const p of pages) {
    for (const m of p.html.matchAll(/tel:([+\d()\s-]{7,})/gi)) { const d = digits(m[1]); if (d.length >= 10) (found[d] ??= new Set()).add(`tel: ${p.url}`); }
    const text = p.html.replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ');
    for (const m of text.matchAll(/(?:\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/g)) (found[digits(m[0])] ??= new Set()).add(`text: ${p.url}`);
  }
  out[r.id] = { company: r.companyName, site, pagesRead: pages.map((p) => p.url), numbers: Object.fromEntries(Object.entries(found).map(([k, v]) => [k, [...v]])) };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
  await new Promise((z) => setTimeout(z, 800));
}
for (const r of inv) {
  const o = out[r.id];
  const want = [r.phone].filter(Boolean).map(digits);
  console.log(`${r.companyName.slice(0, 30)} | dir ${want.join(',') || '-'} | onSite ${o ? (want.some((w) => o.numbers[w]) ? 'MATCH' : 'no-match') : 'no-site'} | site numbers: ${o ? Object.keys(o.numbers).slice(0, 4).join(',') : ''}`);
}
