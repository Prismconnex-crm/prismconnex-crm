// Free, polite scan of each exhibitor's own website for leadership/contact pages: homepage, then same-site links
// whose URL or text names about/team/management/contacts. Saves snippets around job-title words for human review.
// Resumable: skips exhibitors already in site-scan.json. One site at a time, 1.5 s between requests.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const out = `${dir}/site-scan.json`;
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const done = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LINK = /(about|o-?kompanii|o_kompanii|company|team|komanda|rukovod|management|leadership|kontakt|contact|struktur|sotrudnik|staff|people|o-nas|onas|who|partner|press|smi|vacanc)/i;
const LINKTXT = /(о компании|о нас|команда|руководство|контакты|сотрудники|менеджмент|структура|наши специалисты|team|about|contacts)/i;
const TITLE = /(генеральн\S* директор|исполнительн\S* директор|коммерческ\S* директор|директор по \S+|руководител\S* (отдела|направления|проекта|службы|департамента)\S*|основател\S*|сооснователь|учредител\S*|управляющ\S* (партнер|партнёр|директор)|президент|председатель|ректор|начальник|главный инженер|главный архитектор|менеджер по \S+|CEO|founder|managing director|head of \S+|director)/gi;
const strip = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&quot;/g, '"').replace(/&laquo;|&raquo;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; research)', 'accept-language': 'ru,en' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok || !/html/.test(ct)) return { url, status: r.status };
    return { url: r.url, status: r.status, html: await r.text() };
  } catch (e) { return { url, status: 0, error: String(e.cause?.code || e.message) }; }
}
for (const r of inv) {
  if (!r.websiteUrl || done[r.id]) continue;
  let start = r.websiteUrl.replace(/^http:\/\//, 'https://');
  if (/[^\x00-\x7f]/.test(start)) start = new URL(start).href;
  const res = { company: r.companyName, website: r.websiteUrl, pages: [], snippets: [], emails: [], phones: [], linkedin: [], errors: [] };
  let home = await get(start);
  if (!home.html && start !== r.websiteUrl) home = await get(r.websiteUrl);
  if (!home.html) { res.errors.push(`home ${home.status} ${home.error || ''}`); done[r.id] = res; fs.writeFileSync(out, JSON.stringify(done, null, 1)); console.log('FAIL', r.companyName, res.errors[0]); continue; }
  const base = new URL(home.url);
  const links = new Map();
  for (const m of home.html.matchAll(/<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const u = new URL(m[1], base);
      if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
      const txt = strip(m[2]).trim();
      if ((LINK.test(decodeURIComponent(u.pathname)) || LINKTXT.test(txt)) && !/\.(pdf|jpg|png|docx?)$/i.test(u.pathname)) links.set(u.href.split('#')[0], txt);
    } catch {}
  }
  const queue = [home, ...[]];
  const urls = [...links.keys()].slice(0, 8);
  for (const u of urls) { await sleep(1500); queue.push(await get(u)); }
  for (const p of queue) {
    if (!p.html) { res.errors.push(`${p.url} ${p.status} ${p.error || ''}`); continue; }
    res.pages.push(p.url);
    const t = strip(p.html);
    for (const m of t.matchAll(TITLE)) res.snippets.push(`[${p.url}] …${t.slice(Math.max(0, m.index - 120), m.index + 140)}…`);
    for (const m of p.html.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)) if (!/\.(png|jpg|svg|webp|gif)$/i.test(m[0])) res.emails.push(m[0].toLowerCase());
    for (const m of p.html.matchAll(/linkedin\.com\/(in|company)\/[\w%.-]+/gi)) res.linkedin.push(m[0]);
  }
  res.snippets = [...new Set(res.snippets)].slice(0, 40);
  res.emails = [...new Set(res.emails)];
  res.linkedin = [...new Set(res.linkedin)];
  done[r.id] = res;
  fs.writeFileSync(out, JSON.stringify(done, null, 1));
  console.log('OK', r.companyName, res.pages.length, 'pages', res.snippets.length, 'snippets', res.emails.length, 'emails');
  await sleep(1000);
}
