// Read-only. Verify the official LinkedIn company page of every TECHNOBUILD / AAOS exhibitor that has People.
// Candidates: URL already on record, /company/ links on the exhibitor's own website, slug guesses from name/domain.
// VERIFIED = LinkedIn page resolves AND (its listed website is one of the company's own domains — website host or
//            its contacts' corporate email domains — OR the company's own site links to that page).
// Resumable: company-verify.json. Throttled 2.5 s per LinkedIn request.
import fs from 'node:fs';
const DIR = 'reports/linkedin-update';
const inv = JSON.parse(fs.readFileSync(`${DIR}/inventory.json`, 'utf8'));
const outPath = `${DIR}/company-verify.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const cachePath = `${DIR}/li-page-cache.json`;
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'accept-language': 'en' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FREE = /^(gmail|yahoo|hotmail|outlook|mail|yandex|bk|list|inbox|icloud|aol|rambler|protonmail|live|msn|me)\./;
const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; } };
const reg = (h) => { if (!h) return null; const p = h.replace(/^www\./, '').split('.'); return p.slice(-(p.length > 2 && p.at(-2).length <= 3 && p.at(-1).length === 2 ? 3 : 2)).join('.'); };
const norm = (u) => u.replace(/^http:/, 'https:').replace(/^https:\/\/([\w-]+\.)?linkedin\.com/, 'https://www.linkedin.com').replace(/[?#].*$/, '').replace(/\/(about|mycompany|posts|jobs|life)\/?$/, '').replace(/\/$/, '');
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[®"«»|.,&()]/g, ' ')
  .replace(/\b(inc|llc|ltd|corp|corporation|ag|ab|gmbh|co|trading house|interior design|of the ministry.*)\b/g, ' ').trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function liPage(url) {
  if (cache[url]) return cache[url];
  await sleep(2500);
  let res;
  try {
    const r = await fetch(url + '/', { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const h = r.ok ? await r.text() : '';
    let w = (h.match(/about_website[\s\S]{0,400}?href="([^"]+)"/) || [])[1];
    w = w ? decode(w) : null;
    const m = w && w.match(/[?&]url=([^&]+)/);
    if (m) w = decodeURIComponent(m[1]);
    const canon = (h.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
    res = { status: r.status, finalUrl: canon ? norm(decode(canon)) : norm(r.url), title: decode((h.match(/<title>([^<]*)/) || [])[1] ?? '').replace(/ \| LinkedIn$/, '') || null, website: w };
  } catch (e) { res = { error: e.message }; }
  if (res.status !== 999 && !res.error) { cache[url] = res; fs.writeFileSync(cachePath, JSON.stringify(cache, null, 1)); }
  return res;
}
async function siteLinks(site) {
  const links = new Set();
  if (!site) return [];
  for (const p of ['', '/contact', '/contacts', '/about']) {
    try {
      const r = await fetch(new URL(p || '/', site).href, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      const h = await r.text();
      for (const m of h.matchAll(/https?:\/\/(?:[\w-]+\.)?linkedin\.com\/(?:company|showcase)\/[A-Za-z0-9%_.\-]+/g)) links.add(norm(decode(m[0])));
      if (p === '' && links.size) break;
    } catch {}
  }
  return [...links].filter((u) => !/\/company\/(linkedin|wix-com|squarespace|tilda.*)$/i.test(u));
}

for (const [slug, { exhibitors, contacts }] of Object.entries(inv)) {
  const by = {};
  for (const c of contacts) (by[c.exhibitorId] ??= []).push(c);
  for (const e of exhibitors) {
    const cs = by[e.id];
    if (!cs || out[e.id]?.done) continue;
    const site = e.websiteUrl && /^https?:/.test(e.websiteUrl) ? e.websiteUrl : null;
    const own = new Set([reg(host(site ?? '')), ...cs.map((c) => (c.email || '').split('@')[1]?.toLowerCase()).filter((d) => d && !FREE.test(d)).map(reg)].filter(Boolean));
    const fromSite = await siteLinks(site);
    const base = site ? reg(host(site)).split('.')[0] : null;
    const guesses = [slugify(e.companyName), base && /^[a-z0-9-]+$/.test(base) ? base : null].filter(Boolean).map((s) => `https://www.linkedin.com/company/${s}`);
    const cands = [...new Set([e.companyLinkedInUrl ? norm(e.companyLinkedInUrl) : null, ...fromSite, ...guesses].filter(Boolean))].slice(0, 6);
    const checks = [];
    for (const u of cands) {
      const p = await liPage(u);
      const wReg = reg(host(p.website ?? ''));
      const byDomain = p.status === 200 && !!wReg && own.has(wReg);
      const bySite = p.status === 200 && fromSite.includes(u);
      checks.push({ url: u, ...p, websiteReg: wReg, byDomain, bySite, verified: byDomain || bySite });
      if (byDomain && u === norm(e.companyLinkedInUrl ?? '')) break;
    }
    const pick = checks.find((c) => c.verified && c.url === norm(e.companyLinkedInUrl ?? '')) || checks.find((c) => c.byDomain && c.bySite) || checks.find((c) => c.byDomain) || checks.find((c) => c.bySite) || null;
    out[e.id] = { done: true, event: slug, company: e.companyName, website: e.websiteUrl, ownDomains: [...own], onRecord: e.companyLinkedInUrl, fromSite, checks,
      verified: pick ? (pick.finalUrl && /\/(company|showcase)\//.test(pick.finalUrl) ? pick.finalUrl : pick.url) : null, how: pick ? (pick.byDomain ? 'linkedin-website=own-domain' : 'linked-from-own-site') : null };
    fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
    console.log(`${slug.slice(0, 10)} | ${e.companyName} | onRecord=${e.companyLinkedInUrl ?? '-'} | verified=${out[e.id].verified ?? '-'} (${out[e.id].how ?? checks.map((c) => `${c.url.split('/').pop()}:${c.status ?? c.error}:${c.websiteReg ?? '-'}`).join(',')})`);
  }
}
console.log('DONE');
