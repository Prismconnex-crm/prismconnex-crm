// Second, stricter pass over only the staff pages the scan found (about/leadership/team/management/people pages that
// produced candidates). Per page it detects the layout — "Name, then Title" or "Title, then Name" — and pairs every
// name with the adjacent line in that one direction only, so a title is never borrowed from the neighbouring person.
// Output: reports/contact-discovery/aaos/refined.json  { exhibitorId: { company, pages: { url: [ {name,title} ] } } } (resumable)
import fs from 'node:fs';
const dir = 'reports/contact-discovery/aaos';
const scan = JSON.parse(fs.readFileSync(`${dir}/people-scan.json`, 'utf8'));
const outPath = `${dir}/refined.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const STAFF = /(about|leader|team|management|executive|people|company|who-we-are|board|founder|staff|meet|our-story|governance)/i;
const NOT = /(board|investor|advisor|testimonial|resource|case-stud|blog|news|press|event|podcast|webinar|customer|job|career|product|radiosurgery|clinical|patient)/i;
const TITLE = /\b(CEO|CFO|COO|CTO|CMO|CCO|CSO|CIO|CPO|Chief\b|President|Vice President|VP|SVP|EVP|Founder|Co-Founder|Managing Director|General Manager|Director|Head\b|Manager|Chairman|Chair\b|Owner|Partner|Principal|Officer|Counsel|Lead\b|Executive)/;
const NAME = /^(Dr\.? )?[A-Z][a-zA-Z'’\-]+( [A-Z]\.)?( (de|van|von|da|di|del|le|la) )?( ?[A-Z][a-zA-Z'’\-]+){1,2}(,? (MD|M\.D\.|PhD|Ph\.D\.|MBA|DPM|PE|CPA|MS|RN|DO|Jr\.?|Sr\.?|II|III))*$/;
const NOTNAME = /^(Our|The|About|Contact|Learn|Read|Meet|Board|Leadership|Team|Management|Executive|Company|Home|News|Careers|Privacy|Terms|View|More|Products|Solutions|Sales|Customer|Global|North|South|United|New|All|Request|Get|Find|Join|Email|Phone|Call|Investor|Medical|Surgical|Orthopedic|Corporate|Chief|Senior|Vice|President|Director|Head|Founder|Chairman|Executive|General|Managing|Business|Product|Quality|Regulatory|Human|Clinical|Research|Operations|Marketing|Finance|Legal|Supply|Engineering|Strategic|Commercial|Information|Technology|Digital|Partner|Member|Advisory|Scientific|Industry|How|What|Why|Who|Where|When)\b/;
const isName = (l) => !!l && l.length <= 45 && NAME.test(l) && !NOTNAME.test(l) && !TITLE.test(l.replace(/,.*$/, ''));
// A credentials-only line ("DHA, FACHE", "MD, FACP, MBA") sits between name and title on some pages.
const CRED = /^(?:(?:MD|M\.D\.|DO|PhD|Ph\.D\.?|MBA|MHA|MPH|MS|MSN|DNP|APRN|RN|BSN|DHA|FACHE|FACP|FACC|FACS|FAAOS|CPA|JD|PE|CTBS|B\.S\.Ed\.?|DPM|PharmD|Esq\.?)[,\s]*)+$/;
const isTitle = (l) => !!l && l.length <= 100 && TITLE.test(l) && !isName(l);
const lines = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ')
  .replace(/<(br|\/p|\/div|\/h\d|\/li|\/td|\/th|\/span|\/a|\/strong|\/b|\/figcaption|\/dt|\/dd|\/button)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;|&#039;/g, '’').replace(/&#8211;|&ndash;|&#8212;|&mdash;/g, '–').replace(/&[a-z]+;|&#\d+;/g, ' ')
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim().replace(/^[,|•–-]\s*/, '').replace(/\s*[,|•]$/, '')).filter(Boolean);
async function get(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; research)', 'accept-language': 'en' }, signal: AbortSignal.timeout(15000) });
    return r.ok ? await r.text() : null;
  } catch { return null; }
}
export function pairs(html) {
  const L = lines(html);
  let fwd = 0, back = 0;
  const near = (i, d) => (L[i + d] && CRED.test(L[i + d]) ? L[i + 2 * d] : L[i + d]);
  for (let i = 0; i < L.length; i++) if (isName(L[i])) { if (isTitle(near(i, 1))) fwd++; if (isTitle(near(i, -1))) back++; }
  const dirn = fwd >= back ? 1 : -1;
  const res = [];
  for (let i = 0; i < L.length; i++) {
    if (!isName(L[i])) continue;
    let t = L[i + dirn];
    if (t && CRED.test(t)) t = L[i + 2 * dirn];
    if (isTitle(t)) res.push({ name: L[i].replace(/,? (MD|M\.D\.|PhD|Ph\.D\.|MBA|DPM|PE|CPA|MS|RN|DO)\b\.?/g, '').trim(), title: t });
    const m = L[i].match(/^(.*?)\s*[,–|]\s*(.+)$/);
    void m;
  }
  // "Name – Title" / "Name, Title" on one line.
  for (const l of L) {
    const m = l.match(/^((?:Dr\.? )?[A-Z][a-zA-Z'’\-]+(?: [A-Z]\.)?(?: [A-Z][a-zA-Z'’\-]+){1,2})\s*[,–|]\s*(.{3,90})$/);
    if (m && isName(m[1]) && isTitle(m[2]) && !/,/.test(m[2].slice(0, 3))) res.push({ name: m[1], title: m[2] });
  }
  const seen = new Set();
  return { layout: dirn === 1 ? 'name→title' : 'title→name', people: res.filter((p) => !seen.has(p.name.toLowerCase()) && seen.add(p.name.toLowerCase())) };
}
if (process.argv[1].endsWith('refine.mjs')) {
  const jobs = Object.entries(scan).filter(([id]) => !out[id]).map(([id, v]) => ({ id, v, urls: [...new Set(v.candidates.map((c) => c.url))].filter((u) => STAFF.test(new URL(u).pathname) && !NOT.test(new URL(u).pathname)).slice(0, 4) }));
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (jobs.length) {
      const { id, v, urls } = jobs.shift();
      const pages = {};
      for (const u of urls) { const h = await get(u); if (h) pages[u] = pairs(h); await new Promise((z) => setTimeout(z, 1000)); }
      out[id] = { company: v.company, site: v.site, pages };
      fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
    }
  }));
  console.log('DONE', Object.keys(out).length);
}
