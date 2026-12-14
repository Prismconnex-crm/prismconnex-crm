// Free, polite scan of exhibitor websites for named people with job titles (leadership/team/about/contact pages).
//   node scan-people.mjs [sites.json]   sites.json = { exhibitorId: url } overrides/additions (websites found later)
// Output: reports/contact-discovery/aaos/people-scan.json (resumable — finished exhibitors are skipped).
// One site at a time, ≤ 8 pages per site, 1.2 s between requests, 15 s timeout. Candidates are for human review only.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const extra = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : {};
const outPath = `${dir}/people-scan.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LINK = /(leader|team|management|executive|about|company|who-we-are|our-people|people|board|founder|contact|staff|directors|history|meet)/i;
const TITLE = /\b(CEO|CFO|COO|CTO|CMO|CCO|Chief [A-Z][a-z]+( [A-Z][a-z]+)? Officer|President|Vice President|VP|SVP|EVP|Founder|Co-Founder|Managing Director|General Manager|Director|Head of|Manager|Chairman|Owner|Partner|Principal)\b/;
const NAME = /^(Dr\.? )?[A-Z][a-zA-Z'’\-]+( [A-Z]\.)?( [A-Z][a-zA-Z'’\-]+){1,2}(,? (MD|PhD|Ph\.D\.|MBA|DPM|PE|Jr\.|Sr\.|II|III))*$/;
const BAD = /^(Our|The|About|Contact|Learn|Read|Meet|Board|Leadership|Team|Management|Executive|Company|Home|News|Careers|Privacy|Terms|View|More|Products|Solutions|Sales|Customer|Global|North|South|United|New|All|Request|Get|Find|Join|Email|Phone|Call|Investor|Medical|Surgical|Orthopedic|Corporate)\b/;
const lines = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ')
  .replace(/<(br|\/p|\/div|\/h\d|\/li|\/td|\/th|\/span|\/a|\/strong|\/b|\/figcaption|\/dt|\/dd)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, '’').replace(/&#8211;|&ndash;/g, '–').replace(/&[a-z]+;|&#\d+;/g, ' ')
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; research)', 'accept-language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!r.ok || !/html/.test(r.headers.get('content-type') || '')) return { url, status: r.status };
    return { url: r.url, status: r.status, html: await r.text() };
  } catch (e) { return { url, status: 0, error: String(e.cause?.code || e.message).slice(0, 80) }; }
}
const targets = inv.map((r) => ({ r, site: extra[r.id] ?? r.websiteUrl })).filter((t) => t.site);
console.log(`targets ${targets.length}, done ${targets.filter((t) => out[t.r.id]).length}`);
async function scanOne({ r, site }) {
  const res = { company: r.companyName, site, pages: [], candidates: [], emails: [], phones: [], linkedinCompany: [], linkedinPeople: [], errors: [] };
  const home = await get(site);
  if (!home.html) { res.errors.push(`home ${home.status} ${home.error ?? ''}`); out[r.id] = res; fs.writeFileSync(outPath, JSON.stringify(out)); console.log('FAIL', r.companyName, res.errors[0]); return; }
  const host = new URL(home.url).hostname.replace(/^www\./, '');
  const links = new Map();
  for (const m of home.html.matchAll(/<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const u = new URL(m[1], home.url);
      if (u.hostname.replace(/^www\./, '') !== host || /\.(pdf|jpe?g|png|zip|docx?)$/i.test(u.pathname)) continue;
      const score = (/(leader|team|management|executive|board|people|founder)/i.test(u.pathname + m[2]) ? 2 : 0) + (LINK.test(u.pathname) ? 1 : 0);
      if (score) links.set(u.href.split('#')[0], Math.max(score, links.get(u.href.split('#')[0]) ?? 0));
    } catch {}
  }
  const queue = [home];
  for (const u of [...links.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, 7)) { await sleep(1200); queue.push(await get(u)); }
  for (const p of queue) {
    if (!p.html) { res.errors.push(`${p.url} ${p.status} ${p.error ?? ''}`); continue; }
    res.pages.push(p.url);
    const L = lines(p.html);
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      // "Name" line next to a short "Title" line, or "Name, Title" / "Name – Title" on one line.
      if (NAME.test(l) && !BAD.test(l)) {
        for (const j of [i + 1, i - 1, i + 2]) {
          const t = L[j];
          if (t && t.length < 90 && TITLE.test(t) && !NAME.test(t)) { res.candidates.push({ name: l, title: t, url: p.url }); break; }
        }
      }
      const m = l.match(/^((?:Dr\.? )?[A-Z][a-zA-Z'’\-]+(?: [A-Z]\.)?(?: [A-Z][a-zA-Z'’\-]+){1,2})(?:,? (?:MD|PhD|MBA))*\s*[,–—|-]\s*(.{3,80})$/);
      if (m && TITLE.test(m[2]) && !BAD.test(m[1])) res.candidates.push({ name: m[1], title: m[2], url: p.url });
    }
    for (const m of p.html.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)) if (!/\.(png|jpe?g|svg|webp|gif)$/i.test(m[0])) res.emails.push(m[0].toLowerCase());
    for (const m of p.html.matchAll(/href=["']tel:([^"']+)["']/gi)) res.phones.push(decodeURIComponent(m[1]).trim());
    for (const m of p.html.matchAll(/https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/(company|showcase)\/[\w%.\-]+/gi)) res.linkedinCompany.push(m[0].replace(/^http:/, 'https:'));
    for (const m of p.html.matchAll(/https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[\w%.\-]+/gi)) res.linkedinPeople.push(m[0]);
  }
  const seen = new Set();
  res.candidates = res.candidates.filter((c) => { const k = c.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 40);
  for (const k of ['emails', 'phones', 'linkedinCompany', 'linkedinPeople']) res[k] = [...new Set(res[k])].slice(0, 30);
  res.finishedAt = new Date().toISOString();
  out[r.id] = res;
  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log('OK', r.companyName, `${res.pages.length}p ${res.candidates.length}c ${res.linkedinPeople.length}li`);
}
// 4 sites at a time (each site is still fetched one page at a time, 1.2 s apart).
const todo = targets.filter((t) => out[t.r.id]?.site !== t.site);
await Promise.all(Array.from({ length: Number(process.env.SCAN_WORKERS ?? 4) }, async () => { while (todo.length) await scanOne(todo.shift()); }));
console.log('DONE');
