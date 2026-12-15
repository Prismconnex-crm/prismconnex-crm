// Read-only. Find each TECHNOBUILD / AAOS People-tab contact's public LinkedIn profile via a public web search
// (DuckDuckGo HTML; no Prospeo, no paid API). A profile is VERIFIED only when a search result for a
// linkedin.com/in/ URL has, in its own title/snippet:
//   1. the person's full name (every first+last name token), at the start of the title, AND
//   2. the company (an alias of the exhibitor's name, its domain, or its verified LinkedIn page name),
// and exactly one distinct profile passes both checks. Anything ambiguous or partial stays unverified.
// Resumable (people-search.json); 4 s between queries, backs off when the search engine throttles.
import fs from 'node:fs';
const DIR = 'reports/linkedin-update';
const inv = JSON.parse(fs.readFileSync(`${DIR}/inventory.json`, 'utf8'));
const coVerify = fs.existsSync(`${DIR}/company-verify.json`) ? JSON.parse(fs.readFileSync(`${DIR}/company-verify.json`, 'utf8')) : {};
const outPath = `${DIR}/people-search.json`;
const out = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : {};
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'accept-language': 'en-US,en' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const decode = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
export const fold = (s) => ` ${(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’'`]/g, '').replace(/[^a-z0-9а-яё]+/g, ' ').trim()} `;
const GENERIC = new Set(['medical', 'the', 'advanced', 'bone', 'global', 'health', 'international', 'group', 'surgical', 'active', 'plus', 'parity', 'praktika', 'avoc', 'inicial', 'razum', 'altek', 'avix', 'dana', 'strana', 'atlas', 'unik', 'evergen', 'vertex', 'tissue', 'science', 'shoulder', 'dominion', 'endeavor']);
const SUFFIX = /\b(inc|llc|ltd|corp|corporation|ag|ab|gmbh|co|company|sa|spa|group|formerly .*|ihi group|interior design|trading house|development company)\b/g;

export function companyAliases(name, website, liTitle) {
  const a = new Set();
  const clean = fold(name.replace(/[®"«»]/g, ' ')).replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim();
  if (clean) a.add(clean);
  const words = clean.split(' ');
  if (words.length >= 2) a.add(words.slice(0, 2).join(' '));
  if (words[0] && words[0].length >= 5 && !GENERIC.has(words[0])) a.add(words[0]);
  // Distinctive one-word names (≥4 letters, not generic) are aliases on their own.
  if (words.length === 1 && words[0].length >= 4) a.add(words[0]);
  if (website) { try { const b = new URL(website).hostname.replace(/^www\./, '').split('.')[0]; if (b.length >= 5 && !GENERIC.has(b)) a.add(b.replace(/-/g, ' ')); } catch {} }
  if (liTitle) { const t = fold(liTitle).replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim(); if (t.length >= 4) a.add(t); }
  return [...a].filter((x) => x.length >= 4);
}
export function nameTokens(fullName) {
  return fold(fullName.replace(/\(.*?\)/g, ' ')).trim().split(' ').filter((t) => t.length >= 2 && !/^(dr|md|phd|mba|jr|sr|ii|iii|do|rn|pa|ms|mr|mrs)$/.test(t));
}
/** Pure check used by the search and by the tests' spirit: name at the head of the title + company anywhere in the result. */
export function judge(result, fullName, aliases) {
  const toks = nameTokens(fullName);
  if (toks.length < 2) return false;
  const head = fold(result.title.split(/ [-–|] /)[0]);
  const first = toks[0], last = toks.at(-1);
  if (!head.includes(` ${first} `) || !head.includes(` ${last} `)) return false;
  const text = fold(`${result.title} ${result.snippet}`);
  return aliases.some((al) => text.includes(` ${al} `));
}
export function profileUrl(u) {
  const m = u.match(/^https?:\/\/(?:[\w-]+\.)?linkedin\.com\/in\/([^/?#]+)/i);
  return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]).toLowerCase()}` : null;
}

async function ddg(q) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch('https://html.duckduckgo.com/html/', { method: 'POST', headers: { ...UA, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ q }), signal: AbortSignal.timeout(20000) });
      const h = await r.text();
      if (r.status !== 200 || /anomaly-modal|Unfortunately, bots/.test(h)) { console.log(`  throttled (${r.status}), backing off`); await sleep(60000 * (attempt + 1)); continue; }
      const results = [];
      for (const blk of h.split('class="result results_links').slice(1)) {
        const href = (blk.match(/class="result__a" href="([^"]+)"/) || [])[1];
        if (!href) continue;
        let url = decode(href);
        const ud = url.match(/[?&]uddg=([^&]+)/);
        if (ud) url = decodeURIComponent(ud[1]);
        results.push({ url, title: decode((blk.match(/class="result__a"[^>]*>([\s\S]*?)<\/a>/) || [])[1] ?? ''), snippet: decode((blk.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/) || [])[1] ?? '') });
      }
      return { ok: true, results };
    } catch (e) { await sleep(15000); }
  }
  return { ok: false, results: [] };
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  let n = 0;
  for (const [slug, { exhibitors, contacts }] of Object.entries(inv)) {
    const ex = Object.fromEntries(exhibitors.map((e) => [e.id, e]));
    for (const c of contacts) {
      if (out[c.id]?.done) continue;
      const e = ex[c.exhibitorId];
      const liTitle = coVerify[e.id]?.verified ? coVerify[e.id].checks.find((k) => k.verified)?.title : null;
      const aliases = companyAliases(e.companyName, e.websiteUrl, liTitle);
      const short = aliases.slice().sort((a, b) => a.length - b.length).find((x) => x.length >= 5) ?? aliases[0];
      const queries = [`site:linkedin.com/in "${c.fullName.replace(/\(.*?\)/g, '').trim()}" ${short}`];
      const matches = new Map();
      const seen = [];
      let searched = true;
      for (const q of queries) {
        await sleep(4000);
        const res = await ddg(q);
        searched &&= res.ok;
        for (const r of res.results) {
          const p = profileUrl(r.url);
          if (!p) continue;
          const ok = judge(r, c.fullName, aliases);
          seen.push({ p, title: r.title, ok });
          if (ok) matches.set(p, r);
        }
      }
      const verified = matches.size === 1 ? [...matches.keys()][0] : null;
      out[c.id] = { done: searched, event: slug, exhibitorId: e.id, fullName: c.fullName, company: e.companyName, aliases, queries, seen: seen.slice(0, 8),
        verified, evidence: verified ? matches.get(verified) : null, status: verified ? 'verified' : matches.size > 1 ? 'ambiguous' : searched ? 'not-found' : 'search-failed' };
      fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
      n++;
      console.log(`${n} ${slug.slice(0, 6)} | ${c.fullName} @ ${e.companyName} → ${out[c.id].status} ${verified ?? ''}`);
    }
  }
  console.log('DONE');
}
