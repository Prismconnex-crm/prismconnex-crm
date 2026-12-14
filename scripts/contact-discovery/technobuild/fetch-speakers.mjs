// Fetch the Russian speaker pages (forum-100.ru/spikery/<slug>/) of every speaker whose organisation matches an
// exhibitor: name, position (Должность), workplace (Место работы), country. Resumable cache; 1.2 s between requests.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const ru = fs.readFileSync(`${dir}/forum-speakers-ru.html`, 'utf8');
const enMatches = JSON.parse(fs.readFileSync(`${dir}/speaker-matches.json`, 'utf8'));
const cachePath = `${dir}/speaker-pages.json`;
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
const RE = /первостро|акустик|адиабат|адванта|алтек|альтек|капустин|электросерт|антарес|аппиус|аквабарьер|атлас девел|атомстройэкспорт|асэ|аватек|авикс|авм-|авок|малинин|клевер|диван|эфес|фронтон|графф|idt|кенгуру|комсомольская|кортрос|кожинов|брусника|луис|монопол|техбетон|моргулец|паритет|перфекто|плюс интерьер|поревит|практика|пункт е|разум|щербинск|синара|старикова|страна девел|террамат|турков|угмк-застр|юнистрой|уральский институт гпс|витра|вайзбрик|wisebrick|карелия|активное творч/i;
const items = [...ru.matchAll(/speakers-item-title"><a href="([^"]+)">([^<]+)<\/a><\/div><div class="speakers-item-job">([^<]*)/g)].map((m) => ({ slug: m[1], name: m[2], org: m[3].replace(/&quot;/g, '"') }));
const slugs = new Set([...items.filter((i) => RE.test(i.org)).map((i) => i.slug), ...enMatches.map((m) => new URL(m.url).pathname)]);
console.log('pages to read', slugs.size, 'cached', Object.keys(cache).length);
const field = (h, label) => (h.match(new RegExp(`<b>${label}:</b>([^<]*)`)) || [])[1]?.replace(/&quot;/g, '"').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»').replace(/&amp;/g, '&').trim() || null;
for (const slug of slugs) {
  if (cache[slug]) continue;
  const url = `https://forum-100.ru${slug}`;
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; research)' }, signal: AbortSignal.timeout(20000) });
    const h = await r.text();
    const years = [...h.matchAll(/<div class="year">(\d{4})<\/div>/g)].map((m) => m[1]);
    cache[slug] = { url, status: r.status, name: (h.match(/<h1>([^<]+)<\/h1>/) || [])[1]?.trim() || null, fullName: (h.match(/alt="([^"]+)"/) || [])[1] || null, position: field(h, 'Должность'), workplace: field(h, 'Место работы'), country: field(h, 'Страна'), years };
  } catch (e) { cache[slug] = { url, error: String(e.message) }; }
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 1));
  await new Promise((r) => setTimeout(r, 1200));
}
for (const v of Object.values(cache)) console.log(`${v.name} | ${v.position} | ${v.workplace} | ${v.country} | ${v.years?.join(',')} | ${v.url}`);
