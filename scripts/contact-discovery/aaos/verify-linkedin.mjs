// Verify Company LinkedIn pages for AAOS exhibitors (read-only, public guest pages, throttled):
// candidates = the URL already on the exhibitor record + company-page links found on the exhibitor's own official site.
// A page is VERIFIED when the "Website" on the LinkedIn page is the exhibitor's official domain, or when the official
// site itself links to that page and the page resolves (the company's own site pointing at its own page).
// Output: reports/contact-discovery/aaos/linkedin-verify.json (resumable)
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const scan = JSON.parse(fs.readFileSync(`${dir}/people-scan.json`, 'utf8'));
const outPath = `${dir}/linkedin-verify.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reg = (h) => { const p = h.toLowerCase().replace(/^www\./, '').split('.'); return p.slice(-(p.at(-2)?.length <= 3 && p.at(-1).length === 2 ? 3 : 2)).join('.'); };
const norm = (u) => u.replace(/^http:/, 'https:').replace(/^https:\/\/(\w+\.)?linkedin\.com/, 'https://www.linkedin.com').replace(/[?#].*$/, '').replace(/\/$/, '');
const BAD = /\/company\/(wix-com|turbocoating-spa|linkedin)$/;
for (const r of inv) {
  if (out[r.id]) continue;
  const sc = scan[r.id];
  const site = sc?.site ?? r.websiteUrl;
  const siteLinks = [...new Set((sc?.linkedinCompany ?? []).map(norm))].filter((u) => /\/(company|showcase)\/[^/]+$/.test(u) && !BAD.test(u));
  const cands = [...new Set([r.companyLinkedInUrl ? norm(r.companyLinkedInUrl) : null, ...siteLinks].filter(Boolean))];
  if (!cands.length) { out[r.id] = { company: r.companyName, onRecord: r.companyLinkedInUrl ?? null, checks: [], verified: null }; continue; }
  const checks = [];
  for (const u of cands.slice(0, 3)) {
    await sleep(2500);
    let res;
    try {
      const resp = await fetch(u + '/', { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'accept-language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
      const h = resp.ok ? await resp.text() : '';
      let w = (h.match(/about_website[\s\S]{0,400}?href="([^"]+)"/) || [])[1]?.replace(/&amp;/g, '&');
      const m = w?.match(/[?&]url=([^&]+)/); if (m) w = decodeURIComponent(m[1]);
      const name = (h.match(/<title>([^<|]+)/) || [])[1]?.trim() ?? null;
      res = { url: u, status: resp.status, final: norm(resp.url), name, website: w ?? null };
    } catch (e) { res = { url: u, status: 0, error: String(e.cause?.code || e.message) }; }
    const siteDom = site ? reg(new URL(site.startsWith('http') ? site : `https://${site}`).hostname) : null;
    res.websiteMatches = !!(res.website && siteDom && (() => { try { return reg(new URL(res.website.startsWith('http') ? res.website : `https://${res.website}`).hostname) === siteDom; } catch { return false; } })());
    res.linkedFromOfficialSite = siteLinks.includes(u);
    checks.push(res);
  }
  const ok = (c) => c.status === 200 && /\/(company|showcase)\//.test(c.final ?? '') && (c.websiteMatches || c.linkedFromOfficialSite);
  // Prefer a slug URL over a numeric-id URL, and a website match over a site link.
  const good = checks.filter(ok).sort((a, b) => (b.websiteMatches - a.websiteMatches) || (/\/\d+$/.test(a.final) - /\/\d+$/.test(b.final)));
  out[r.id] = { company: r.companyName, onRecord: r.companyLinkedInUrl ?? null, checks, verified: good[0]?.final ?? null, how: good[0] ? (good[0].websiteMatches ? 'LinkedIn page lists the official website' : 'linked from the official website') : null };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
  console.log(`${r.companyName} → ${out[r.id].verified ?? '-'} ${out[r.id].how ?? checks.map((c) => c.status + ' ' + (c.website ?? '')).join(' ; ')}`.slice(0, 220));
}
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log('DONE');
