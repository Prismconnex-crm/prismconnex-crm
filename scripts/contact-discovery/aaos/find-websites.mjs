// Find official websites for AAOS exhibitors that have none on record (read-only, free):
//  1. the exhibitor's Company LinkedIn page on record → its "Website" field;
//  2. domain candidates built from the company name, accepted only when the homepage's title/body carries the
//     company's distinctive name words.
// Output: reports/contact-discovery/aaos/found-websites.json (resumable).
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const outPath = `${dir}/found-websites.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const INTERNAL = /^(AAOS |Guest Nation Booth|Innovation Theater|Orthopaedic Video Theater|OLC Education)/;
const STOP = new Set(['inc', 'llc', 'ltd', 'co', 'corp', 'corporation', 'company', 'limited', 'gmbh', 'kg', 'ag', 'sa', 'spa', 's', 'r', 'l', 'a', 'srl', 'the', 'of', 'and', 'group', 'medical', 'technology', 'technologies', 'science', 'development', 'pvt', 'private', 'international', 'usa', 'u', 'as', 'san', 'tic', 'ac', 'y', 'de', 'e', 'instruments', 'instrument', 'device', 'devices', 'equipment', 'apparatus', 'appliance', 'biotechnology', 'health', 'healthcare', 'solutions', 'systems']);
const words = (n) => n.toLowerCase().replace(/[®™.,()&'’/|-]/g, ' ').split(/\s+/).filter(Boolean);
const key = (n) => words(n).filter((w) => !STOP.has(w));
async function get(url, ua = 'Mozilla/5.0 (compatible; research)') {
  try {
    const r = await fetch(url, { headers: { 'user-agent': ua, 'accept-language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
    return { status: r.status, url: r.url, html: r.ok ? await r.text() : '' };
  } catch (e) { return { status: 0, url, html: '', error: String(e.cause?.code || e.message) }; }
}
const PARKED = /(domain (is )?for sale|buy this domain|parked|godaddy|sedo|hugedomains|this domain|coming soon|account suspended)/i;
function matches(html, name) {
  const title = (html.match(/<title[^>]*>([^<]*)/i) || [])[1] ?? '';
  const text = (title + ' ' + html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').slice(0, 60000)).toLowerCase();
  if (PARKED.test(title) || html.length < 1500) return null;
  const k = key(name);
  if (!k.length) return null;
  const hits = k.filter((w) => text.includes(w));
  const full = text.includes(name.toLowerCase().replace(/[®™]/g, '').split(/,|\(/)[0].trim());
  return (full || hits.length === k.length) ? title.trim().slice(0, 120) : null;
}
for (const r of inv) {
  if (r.websiteUrl || out[r.id]) continue;
  if (INTERNAL.test(r.companyName)) { out[r.id] = { company: r.companyName, website: null, how: 'AAOS-run booth/lounge/theater — not a company' }; continue; }
  let found = null;
  if (r.companyLinkedInUrl) {
    await sleep(2500);
    const p = await get(r.companyLinkedInUrl.replace(/^http:/, 'https:'), 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36');
    let site = (p.html.match(/about_website[\s\S]{0,400}?href="([^"]+)"/) || [])[1];
    if (site) {
      site = site.replace(/&amp;/g, '&');
      const m = site.match(/[?&]url=([^&]+)/);
      if (m) site = decodeURIComponent(m[1]);
      const h = await get(site);
      found = { website: site, how: `Website field of the Company LinkedIn page on record (${r.companyLinkedInUrl})`, homepageTitle: (h.html.match(/<title[^>]*>([^<]*)/i) || [])[1]?.trim() ?? null, homepageStatus: h.status };
    }
  }
  if (!found) {
    const k = key(r.companyName);
    const w = words(r.companyName.split(/,|\(/)[0]).filter((x) => !['inc', 'llc', 'ltd', 'co', 'corp', 'corporation', 'company', 'limited', 'the', 'gmbh', 'kg', 'ag', 'sa', 'spa'].includes(x));
    const stems = [...new Set([w.join(''), w.join('-'), k.join(''), k.slice(0, 2).join(''), k[0]].filter((s) => s && s.length >= 4))];
    const tlds = ['com', ...(/china|beijing|shanghai|jiangsu|changzhou|suzhou|hangzhou|hefei|guangzhou|ningbo|qingdao|wuhan|xinhua/i.test(r.companyName) ? ['cn', 'com.cn'] : []), ...(/korea/i.test(r.companyName + r.country) ? ['co.kr'] : []), ...(/s\.r\.l|spa\b/i.test(r.companyName) ? ['it'] : [])];
    for (const s of stems) {
      for (const t of tlds) {
        const url = `https://www.${s}.${t}/`;
        const h = await get(url);
        const title = h.html && matches(h.html, r.companyName);
        if (title) { found = { website: h.url, how: `domain check: homepage title/text carries the company name`, homepageTitle: title, homepageStatus: h.status }; break; }
        await sleep(400);
      }
      if (found) break;
    }
  }
  out[r.id] = { company: r.companyName, ...(found ?? { website: null, how: 'not found by LinkedIn website field or domain check' }) };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
  console.log(`${r.companyName} → ${out[r.id].website ?? '-'} (${out[r.id].homepageTitle ?? out[r.id].how})`.slice(0, 200));
}
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log('DONE');
