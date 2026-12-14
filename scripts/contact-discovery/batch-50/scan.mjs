// Free public-web scan of each exhibitor's OWN website (home + up to 4 team/about/contact pages).
// Respects robots.txt (User-agent: *), ~700 ms between pages of one site, 12 s timeout, no logins/CAPTCHAs.
// Resumable: one JSON line per finished exhibitor in scan.jsonl; finished ids are skipped on re-run.
//   node scan.mjs [--workers=40] [--max=N]
// No Prospeo / paid API is imported or called.
import fs from 'node:fs';
const arg = (n, d) => process.argv.find((v) => v.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const WORKERS = Number(arg('workers', 40)), MAX = Number(arg('max', 1e9));
const ev = JSON.parse(fs.readFileSync('events.json', 'utf8'));
const inv = JSON.parse(fs.readFileSync('inventory.json', 'utf8'));
const SKIP = new Set(['bett-show-london-2027-01-20', 'calgary-boat-and-outdoors-show-calgary-ab-2027-02-19-31416']); // master reference; duplicate listing
const order = new Map(ev.map((e, i) => [e[2], i]));
const OUT = arg('out', 'scan.jsonl');
const done = new Set(fs.readdirSync('.').filter((f) => /^scan.*\.jsonl$/.test(f)).flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l).id; } catch { return null; } })));
const todo = inv.exhibitors.filter((x) => x.websiteUrl && !SKIP.has(x.eventSlug) && !done.has(x.id)).sort((a, b) => order.get(a.eventSlug) - order.get(b.eventSlug)).slice(0, MAX);
if (process.argv.includes('--reverse')) todo.reverse();
const log = (s) => fs.appendFileSync('activity.log', `${new Date().toISOString()} ${s}\n`);
log(`scan start: ${todo.length} exhibitors to scan (${done.size} already done), ${WORKERS} workers`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (compatible; PrismconnexResearch/1.0)';
async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en,*;q=0.5' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) return { url, status: r.status };
    if (!/html|text\/plain/.test(ct)) return { url: r.url, status: r.status, skip: ct };
    const body = (await r.text()).slice(0, 1_500_000);
    return { url: r.url, status: r.status, html: body };
  } catch (e) { return { url, status: 0, error: String(e.cause?.code || e.name || e.message).slice(0, 60) }; }
}
function robotsRules(txt) {
  const dis = []; let on = false;
  for (const raw of (txt || '').split(/\r?\n/)) {
    const l = raw.replace(/#.*/, '').trim(); if (!l) continue;
    const [k, ...v] = l.split(':'); const val = v.join(':').trim();
    if (/^user-agent$/i.test(k)) on = val === '*';
    else if (on && /^disallow$/i.test(k) && val) dis.push(val);
  }
  return (path) => !dis.some((d) => d === '/' ? true : path.startsWith(d.replace(/\*.*$/, '')));
}
const LINK = /(leader|team|management|executive|about|who-we-are|our-people|people|board|founder|contact|staff|directors|meet|impressum|imprint|kontakt|ueber-uns|uber-uns|unternehmen|equipe|qui-sommes|a-propos|chi-siamo|contatti|quienes-somos|nosotros|equipo|contacto|over-ons|ons-team|medewerkers|contato|sobre|equipa|o-nas|kontakty|zespol|hakkimizda|iletisim|ekibimiz)/i;
const STRONG = /(leader|team|management|executive|board|people|founder|directors|equipe|equipo|ons-team|medewerkers|zespol|ekibimiz|ansprechpartner|ueber-uns|our-people)/i;
const lines = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<svg[\s\S]*?<\/svg>/gi, ' ')
  .replace(/<(br|\/p|\/div|\/h\d|\/li|\/td|\/th|\/span|\/a|\/strong|\/b|\/figcaption|\/dt|\/dd|\/section|\/article)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;|&#039;|&#39;/g, '’').replace(/&#8211;|&ndash;|&#8212;|&mdash;/g, '–')
  .replace(/&([a-z]+);/gi, (m, n) => ({ eacute: 'é', egrave: 'è', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß', ccedil: 'ç', aacute: 'á', oacute: 'ó', iacute: 'í', uacute: 'ú', atilde: 'ã', otilde: 'õ', ntilde: 'ñ', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', Eacute: 'É' })[n] ?? ' ')
  .replace(/&#\d+;/g, ' ').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
async function scanOne(x) {
  const res = { id: x.id, eventSlug: x.eventSlug, site: x.websiteUrl, pages: [], blocks: [], emails: [], phones: [], liCompany: [], liPeople: [], jsonld: [], errors: [] };
  let site = x.websiteUrl.trim(); if (!/^https?:\/\//i.test(site)) site = 'https://' + site;
  const home = await get(site);
  if (!home.html) { res.errors.push(`home ${home.status} ${home.error ?? home.skip ?? ''}`.trim()); return res; }
  let origin; try { origin = new URL(home.url).origin; } catch { res.errors.push('bad url'); return res; }
  const host = new URL(home.url).hostname.replace(/^www\./, '');
  const robots = await get(origin + '/robots.txt');
  const allowed = robotsRules(robots.html || '');
  if (!allowed(new URL(home.url).pathname)) { res.errors.push('robots.txt disallows'); return res; }
  const links = new Map();
  for (const m of home.html.matchAll(/<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const u = new URL(m[1], home.url);
      if (u.hostname.replace(/^www\./, '') !== host || /\.(pdf|jpe?g|png|zip|docx?|xlsx?)$/i.test(u.pathname) || !allowed(u.pathname)) continue;
      const t = u.pathname + ' ' + m[2].replace(/<[^>]+>/g, ' ');
      const score = (STRONG.test(t) ? 2 : 0) + (LINK.test(t) ? 1 : 0);
      const k = u.origin + u.pathname;
      if (score && k !== home.url) links.set(k, Math.max(score, links.get(k) ?? 0));
    } catch {}
  }
  const queue = [home];
  for (const u of [...links.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, 4)) { await sleep(700); queue.push(await get(u)); }
  for (const p of queue) {
    if (!p.html) { res.errors.push(`${p.url} ${p.status} ${p.error ?? ''}`.trim()); continue; }
    res.pages.push(p.url);
    const L = lines(p.html);
    // keep short text windows only (name/title candidates are decided later, offline)
    res.blocks.push({ url: p.url, lines: L.filter((l) => l.length <= 120).slice(0, 2500) });
    for (const m of p.html.matchAll(/mailto:([^"'?>\s]+)/gi)) res.emails.push(decodeURIComponent(m[1]).toLowerCase().trim());
    for (const m of p.html.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) if (!/\.(png|jpe?g|svg|webp|gif)$/i.test(m[0])) res.emails.push(m[0].toLowerCase());
    for (const m of p.html.matchAll(/href=["']tel:([^"']+)["']/gi)) res.phones.push({ n: decodeURIComponent(m[1]).trim(), url: p.url, home: p === home });
    for (const m of p.html.matchAll(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/[\w%.\-]+/gi)) res.liCompany.push({ u: m[0].replace(/^http:/, 'https:'), url: p.url });
    for (const m of p.html.matchAll(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[\w%.\-]+/gi)) res.liPeople.push({ u: m[0].replace(/^http:/, 'https:'), url: p.url });
    for (const m of p.html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try { const walk = (o) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(walk); if (o['@type'] === 'Person' && o.name) res.jsonld.push({ name: o.name, jobTitle: o.jobTitle ?? null, url: p.url, sameAs: o.sameAs ?? null }); Object.values(o).forEach(walk); }; walk(JSON.parse(m[1])); } catch {}
    }
  }
  res.emails = [...new Set(res.emails)].slice(0, 60);
  res.finalHost = host;
  return res;
}
let n = 0; const t0 = Date.now();
await Promise.all(Array.from({ length: WORKERS }, async () => {
  while (todo.length) {
    const x = todo.shift();
    const r = await scanOne(x).catch((e) => ({ id: x.id, eventSlug: x.eventSlug, site: x.websiteUrl, errors: ['crash ' + String(e.message).slice(0, 80)], pages: [] }));
    r.finishedAt = new Date().toISOString();
    if (!process.argv.includes('--reverse') || true) fs.appendFileSync(OUT, JSON.stringify(r) + '\n');
    if (++n % 100 === 0) { console.log(`${n} scanned, ${todo.length} left, ${Math.round((Date.now() - t0) / 1000)}s`); log(`scan progress ${n} done, ${todo.length} left`); }
  }
}));
log(`scan finished batch: ${n} exhibitors in ${Math.round((Date.now() - t0) / 1000)}s`);
console.log('DONE', n);
