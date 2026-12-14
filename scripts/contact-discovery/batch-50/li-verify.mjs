// Company LinkedIn for companies that got People-tab contacts but have no company page yet. Candidate slugs are
// derived from the company name / domain; a page is accepted ONLY if LinkedIn's public page lists a website on the
// company's own registrable domain. Polite: one request at a time, 3 s apart; stops on throttling (HTTP 999/429).
import fs from 'node:fs'; import { client } from './db.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = fs.existsSync('li-verify.json') ? JSON.parse(fs.readFileSync('li-verify.json', 'utf8')) : {};
const c = await client();
const ids = fs.readFileSync('ledger.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((l) => l.op === 'insert').map((l) => l.id);
const rows = (await c.query(`SELECT DISTINCT e.id, e."companyName", e."websiteUrl" FROM "ExhibitorContact" x JOIN "EventExhibitor" e ON e.id = x."exhibitorId" WHERE x.id = ANY($1) AND coalesce(x."companyLinkedInUrl",'') = '' AND coalesce(e."companyLinkedInUrl",'') = ''`, [ids])).rows;
await c.end();
const scans = new Map(); for (const f of fs.readdirSync('.').filter((f) => /^scan.*\.jsonl$/.test(f))) for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); if (!scans.has(r.id)) scans.set(r.id, r); } catch {} }
const reg = (h) => { const p = h.replace(/^www\./, '').toLowerCase().split('.'); return (p.length > 2 && /^(co|com|org|net|ac|gov)$/.test(p[p.length - 2]) ? p.slice(-3) : p.slice(-2)).join('.'); };
const fold = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
console.log('companies', rows.length);
let throttled = 0;
for (const r of rows) {
  if (out[r.id]?.done) continue;
  const own = new Set([r.websiteUrl, scans.get(r.id)?.finalHost].filter(Boolean).map((u) => { try { return reg(new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname); } catch { return null; } }).filter(Boolean));
  const base = fold(r.companyName).replace(/\b(gmbh|ag|ltd|limited|inc|llc|srl|s\.?r\.?l|spa|s\.?p\.?a|sas|sa|bv|b\.v|nv|co|kg|plc|corp|corporation|company|oy|ab|as|aps|pty|pvt|private|fzco|fze|fzc|llp|lp|s\.?a\.?s|sarl|e\.?v)\b\.?/g, ' ').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const dom = [...own][0]?.split('.')[0];
  const cands = [...new Set([base, dom, base.split('-').slice(0, 2).join('-')].filter((s) => s && s.length > 2))].slice(0, 3);
  const res = { company: r.companyName, own: [...own], tried: [] };
  for (const s of cands) {
    await sleep(3000);
    let st = 0, site = null, title = null;
    try {
      const resp = await fetch(`https://www.linkedin.com/company/${s}/`, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'accept-language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
      st = resp.status; const h = await resp.text();
      title = h.match(/<title>([^<]*)/)?.[1] ?? null;
      const m = h.match(/about_website[^>]*href="[^"]*url=([^&"]+)/); if (m) site = decodeURIComponent(m[1]);
    } catch (e) { st = 0; }
    res.tried.push({ slug: s, status: st, site, title });
    if (st === 999 || st === 429) { throttled++; break; }
    if (site) { let h = null; try { h = reg(new URL(site).hostname); } catch {} if (h && own.has(h)) { res.url = `https://www.linkedin.com/company/${s}`; res.evidence = `LinkedIn page "${title}" lists ${site}`; break; } }
  }
  res.done = !res.tried.some((t) => t.status === 999 || t.status === 429);
  out[r.id] = res; fs.writeFileSync('li-verify.json', JSON.stringify(out, null, 1));
  if (throttled >= 3) { console.log('throttled — stopping'); break; }
}
console.log('verified', Object.values(out).filter((v) => v.url).length, 'of', Object.keys(out).length);
