// For exhibitors whose site had no tel: link: read the official site's contact page(s) and print phone-like text
// with its surrounding words, for manual choice of the main company number. Read-only.
//   node scan-contact-phones.mjs "<company>" ...
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const scan = JSON.parse(fs.readFileSync(`${dir}/people-scan.json`, 'utf8'));
const names = process.argv.slice(2);
const out = {};
const get = async (u) => { try { const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36', 'accept-language': 'en' }, signal: AbortSignal.timeout(15000) }); return r.ok ? { url: r.url, html: await r.text() } : null; } catch { return null; } };
const text = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const PHONE = /(?:\+|00)?\(?\d{1,4}\)?[\s.\-/]?\(?\d{1,4}\)?(?:[\s.\-/]?\d{2,4}){2,4}/g;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (names.length) {
    const n = names.shift();
    const v = Object.values(scan).find((x) => x.company === n);
    if (!v) { out[n] = ['(no scan)']; continue; }
    const base = new URL(v.site.startsWith('http') ? v.site : `https://${v.site}`);
    const home = await get(base.href);
    const links = home ? [...home.html.matchAll(/href="([^"#]+)"/g)].map((m) => { try { return new URL(m[1], home.url).href; } catch { return null; } })
      .filter((u) => u && new URL(u).hostname.replace(/^www\./, '') === new URL(home.url).hostname.replace(/^www\./, '') && /contact|kontakt|impressum|imprint|locations|about/i.test(u)) : [];
    const pages = [home, ...(await Promise.all([...new Set(links)].slice(0, 3).map(get)))].filter(Boolean);
    const hits = [];
    for (const p of pages) {
      const t = text(p.html);
      for (const m of t.matchAll(/(phone|tel|telephone|call|main|office|headquarters|hq|t:|p:|fax)[^0-9+]{0,25}((?:\+|00)?[\d(][\d\s().\-/]{7,20}\d)/gi)) {
        const digits = m[2].replace(/\D/g, '');
        if (digits.length >= 9 && digits.length <= 15 && !/^(19|20)\d{2}/.test(digits.slice(0, 4)) || /^\+/.test(m[2])) hits.push(`${m[1]}: ${m[2].trim()}  [${new URL(p.url).pathname}]`);
      }
    }
    out[n] = [...new Set(hits)].slice(0, 6);
  }
}));
for (const [n, h] of Object.entries(out)) console.log(`## ${n}\n   ${h.join('\n   ') || '-'}`);
fs.writeFileSync(`${dir}/contact-phones.json`, JSON.stringify(out, null, 1));
