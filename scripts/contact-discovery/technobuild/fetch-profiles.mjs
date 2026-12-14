// Read each exhibitor's official forum profile (forum-100.ru/eksponenty/<slug>/, Russian) — contact block + description.
import fs from 'node:fs';
const dir = 'reports/contact-discovery/technobuild';
const inv = JSON.parse(fs.readFileSync(`${dir}/inventory.json`, 'utf8')).rows;
const outPath = `${dir}/forum-profiles.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const strip = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;|&laquo;|&raquo;/g, '"').replace(/&mdash;/g, '—').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
for (const r of inv) {
  if (out[r.id] || !r.sourceDetailUrl) continue;
  const url = r.sourceDetailUrl.replace('forum-100.com', 'forum-100.ru');
  try {
    const h = await (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; research)' }, signal: AbortSignal.timeout(20000) })).text();
    const t = strip(h);
    const a = t.indexOf('Главная Выставка Участники');
    const b = t.indexOf('Выставка Награды Программа', a + 10);
    out[r.id] = { company: r.companyName, url, text: t.slice(a >= 0 ? a : 0, b > a ? b : a + 3000) };
  } catch (e) { out[r.id] = { company: r.companyName, url, error: e.message }; }
  fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
  await new Promise((s) => setTimeout(s, 1000));
}
for (const v of Object.values(out)) { const m = v.text?.match(/(Контактное лицо|Руководитель|директор|Директор|основател|Основател)[^.]{0,160}/g); if (m) console.log(v.company, '::', m.slice(0, 3).join(' || ')); }
