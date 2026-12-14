// Check candidate official domains (my own leads) for no-website exhibitors: fetch each homepage and print its
// title, so a human can accept only those that are clearly the exhibitor. Read-only; results cached.
//   node verify-domains.mjs candidates.json   ({ "<company name>": ["domain", …] })
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const cands = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const cachePath = `${dir}/domain-checks.json`;
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
const get = async (url) => {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'accept-language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const h = await r.text();
    return { status: r.status, final: r.url, title: ((h.match(/<title[^>]*>([^<]*)/i) || [])[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 110), len: h.length };
  } catch (e) { return { status: 0, error: String(e.cause?.code || e.message).slice(0, 60) }; }
};
const jobs = Object.entries(cands).flatMap(([name, ds]) => ds.map((d) => [name, d]));
const todo = jobs.filter(([, d]) => !cache[d]);
await Promise.all(Array.from({ length: 6 }, async () => { while (todo.length) { const [, d] = todo.shift(); cache[d] = await get(`https://${d.replace(/^https?:\/\//, '')}`); fs.writeFileSync(cachePath, JSON.stringify(cache, null, 1)); } }));
for (const [name, d] of jobs) { const c = cache[d]; console.log(`${name.slice(0, 34)} | ${d} | ${c.status} | ${c.final ?? ''} | ${c.title ?? c.error}`); }
