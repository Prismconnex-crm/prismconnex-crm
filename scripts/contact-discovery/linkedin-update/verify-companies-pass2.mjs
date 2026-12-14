// Read-only second pass for companies the domain check could not settle. For each LinkedIn candidate that resolved
// (or was rate-limited), fetch the website LinkedIn lists and VERIFY when:
//  (a) that website redirects to one of the company's own domains, or
//  (b) that website links to this LinkedIn company page, or
//  (c) no own domain is known AND the LinkedIn page name and the website's <title>/og:site_name both carry the
//      exhibitor's core name.
// Output: company-verify-pass2.json  { exhibitorId: { verified, how, evidence } }
import fs from 'node:fs';
const DIR = 'reports/linkedin-update';
const co = JSON.parse(fs.readFileSync(`${DIR}/company-verify.json`, 'utf8'));
const outPath = `${DIR}/company-verify-pass2.json`;
const out = {};
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'accept-language': 'en' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; } };
const reg = (h) => { if (!h) return null; const p = h.split('.'); return p.slice(-(p.length > 2 && p.at(-2).length <= 3 && p.at(-1).length === 2 ? 3 : 2)).join('.'); };
const fold = (s) => ` ${(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const core = (n) => fold(n.replace(/[®]/g, '')).replace(/\b(inc|llc|ltd|corp|corporation|ag|ab|co|sa|ihi group|dr suwelack ag)\b/g, ' ').replace(/\s+/g, ' ').trim();
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
async function liPage(url) {
  await sleep(3000);
  try {
    const r = await fetch(url + '/', { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const h = r.ok ? await r.text() : '';
    let w = (h.match(/about_website[\s\S]{0,400}?href="([^"]+)"/) || [])[1];
    w = w ? decode(w) : null; const m = w && w.match(/[?&]url=([^&]+)/); if (m) w = decodeURIComponent(m[1]);
    return { status: r.status, title: decode((h.match(/<title>([^<]*)/) || [])[1] ?? '').replace(/ \| LinkedIn$/, '') || null, website: w };
  } catch (e) { return { error: e.message }; }
}
async function site(url) {
  try {
    const r = await fetch(/^https?:/.test(url) ? url : `https://${url}`, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const h = await r.text();
    return { finalHost: host(r.url), title: decode((h.match(/<title[^>]*>([^<]*)/i) || [])[1] ?? ''), ogSite: decode((h.match(/og:site_name"\s+content="([^"]+)"/i) || [])[1] ?? ''),
      liSlugs: [...h.matchAll(/linkedin\.com\/(?:company|showcase)\/([A-Za-z0-9%_.\-]+)/g)].map((m) => m[1].toLowerCase()) };
  } catch (e) { return { error: e.message }; }
}
for (const [id, v] of Object.entries(co)) {
  if (v.verified) continue;
  const own = new Set(v.ownDomains);
  const name = core(v.company);
  for (const c of v.checks) {
    if (!(c.status === 200 || c.status === 429)) continue;
    const p = c.status === 429 ? { ...(await liPage(c.url)) } : c;
    if (p.status !== 200) continue;
    const slug = c.url.split('/').pop().toLowerCase();
    // Redirect check for own domain, even when the LinkedIn website field is malformed.
    if (own.size && v.website) {
      const s0 = await site(v.website);
      if (s0.liSlugs?.includes(slug)) { out[id] = { company: v.company, verified: c.url, how: 'own-site-links-page', evidence: v.website }; break; }
    }
    if (!p.website || !/\./.test(p.website)) continue;
    const s = await site(p.website);
    if (s.error) continue;
    const finalReg = reg(s.finalHost);
    const liTitle = core(p.title ?? '');
    const siteText = fold(`${s.title} ${s.ogSite}`);
    const nameMatch = name && (` ${liTitle} `.includes(` ${name} `) || ` ${name} `.includes(` ${liTitle} `)) && liTitle.length >= 3;
    const siteName = name.split(' ').filter((w) => w.length >= 3).slice(0, 2).every((w) => siteText.includes(` ${w} `)) || siteText.includes(` ${liTitle} `);
    let how = null;
    if (own.size && own.has(finalReg)) how = `linkedin-website ${p.website} redirects to own domain ${finalReg}`;
    else if (s.liSlugs.includes(slug)) how = `listed website ${p.website} links back to this page`;
    else if (!own.size && nameMatch && siteName) how = `no own domain on record; LinkedIn name "${p.title}" and site "${(s.ogSite || s.title).trim().slice(0, 60)}" both match`;
    console.log(`${v.company} | ${c.url} | li="${p.title}" site=${p.website}→${s.finalHost} title="${s.title.trim().slice(0, 50)}" backlink=${s.liSlugs.includes(slug)} nameMatch=${nameMatch} siteName=${siteName} => ${how ? 'VERIFIED' : 'no'}`);
    if (how) { out[id] = { company: v.company, verified: c.url, how, evidence: { liTitle: p.title, website: p.website, finalHost: s.finalHost, siteTitle: s.title.trim() } }; break; }
  }
}
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log('DONE', Object.keys(out).length);
