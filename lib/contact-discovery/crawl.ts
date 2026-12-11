/**
 * Polite crawl of one company's official website for contact evidence:
 * robots.txt respected, sitemap read, team/contact/legal pages visited first,
 * a pause between requests, transient failures retried. The fetcher is
 * injectable so tests run offline.
 */
import { harvestEmails, jsonLdPeople, linkedInLinks, rootOf, type HarvestedEmail, type JsonLdPerson, type LinkedInLink } from "@/lib/contact-discovery/extract";

export type PageFetch = (url: string) => Promise<{ status: number; url: string; body: string; error?: string }>;

export type CrawlOptions = {
  fetchPage?: PageFetch;
  maxPages?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Extra domains that count as the company's own (e.g. the domain of a directory email). */
  extraOwnDomains?: string[];
};

export type PageEmail = HarvestedEmail & { sourceUrl: string };
export type PagePerson = JsonLdPerson & { sourceUrl: string };
export type PageLinkedIn = LinkedInLink & { sourceUrl: string };

export type CrawlResult = {
  startUrl: string;
  finalUrl: string | null;
  domain: string | null;
  ownRoots: string[];
  homeStatus: number;
  robotsBlocksAll: boolean;
  pagesVisited: string[];
  emails: PageEmail[];
  people: PagePerson[];
  linkedIn: PageLinkedIn[];
  notes: string[];
};

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function defaultFetchPage(timeoutMs = 20000, retries = 1): PageFetch {
  return async (url) => {
    let last: { status: number; url: string; body: string; error?: string } = { status: 0, url, body: "" };
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "accept-language": "en-GB,en;q=0.9" },
          signal: ctl.signal,
          redirect: "follow",
        });
        const type = res.headers.get("content-type") ?? "";
        const body = res.ok && /html|xml|text/.test(type) ? (await res.text()).slice(0, 3_000_000) : "";
        last = { status: res.status, url: res.url || url, body };
        // retry only server errors / rate limiting
        if (res.status < 500 && res.status !== 429) return last;
      } catch (error) {
        last = { status: 0, url, body: "", error: (error as Error).name };
      } finally {
        clearTimeout(timer);
      }
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    return last;
  };
}

type Robots = { allowed: (u: string) => boolean; sitemaps: string[]; blocksAll: boolean };

export function parseRobots(body: string): Robots {
  const disallow: string[] = [];
  let applies = false;
  let lastWasAgent = false;
  for (const line of body.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).replace(/#.*$/, "").trim();
    if (key === "user-agent") {
      applies = lastWasAgent ? applies || value === "*" : value === "*";
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (applies && key === "disallow" && value) disallow.push(value);
  }
  const rules = disallow.map(
    (d) => new RegExp("^" + d.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"))
  );
  return {
    allowed: (u) => {
      try {
        const x = new URL(u);
        return !rules.some((re) => re.test(x.pathname + x.search));
      } catch {
        return false;
      }
    },
    sitemaps: Array.from(body.matchAll(/^sitemap:\s*(\S+)/gim)).map((m) => m[1]),
    blocksAll: disallow.includes("/"),
  };
}

const PRIORITY: Array<[RegExp, number]> = [
  [/(^|\/)(team|our-team|meet-the-team|the-team|people|our-people|leadership|leadership-team|management|management-team|staff|board|board-of-directors|founders?|who-we-are|directors?|executives?|executive-team)(\/|$|\.)/i, 100],
  [/(contact|kontakt|contacto|impressum|imprint|mentions-legales|legal-notice|company-profile|about|over-ons|uber-uns|chi-siamo|qui-sommes)/i, 70],
  [/(privacy|gdpr|data-protection|datenschutz|terms|legal)/i, 50],
  [/(press|media|newsroom|sales|distribut|reseller|offices|locations)/i, 30],
];
const SKIP =
  /\.(pdf|jpe?g|png|gif|zip|docx?|xlsx?|pptx?|mp4|mp3|svg|webp|ico|css|js)(\?|$)|\/(wp-json|feed|tag|tags|category|author|cart|checkout|login|account|my-account|search|wp-admin|wp-login)\b|[?&](page|filter|sort|spec|subspec|add-to-cart|replytocom)=/i;

export function pageScore(url: string, linkText = ""): number {
  if (SKIP.test(url)) return -1;
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return -1;
  }
  const hay = path + " " + linkText.toLowerCase();
  for (const [re, score] of PRIORITY) if (re.test(hay)) return score - Math.min(20, path.split("/").length * 2);
  return -1;
}

function anchors(html: string, base: string): Array<{ url: string; text: string }> {
  const out: Array<{ url: string; text: string }> = [];
  for (const m of Array.from(html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi))) {
    try {
      out.push({ url: new URL(m[1].replace(/&amp;/g, "&"), base).href, text: m[2].replace(/<[^>]+>/g, " ").trim() });
    } catch {
      /* bad href */
    }
  }
  return out;
}

async function sitemapUrls(fetchPage: PageFetch, list: string[], depth = 0): Promise<string[]> {
  const out: string[] = [];
  for (const sm of list.slice(0, 4)) {
    const r = await fetchPage(sm);
    const locs = Array.from(r.body.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\s\]]+)/gi)).map((m) => m[1]);
    const nested = locs.filter((u) => /\.xml(\.gz)?$/i.test(u));
    out.push(...locs.filter((u) => !/\.xml/i.test(u)));
    if (depth < 1 && nested.length) {
      const wanted = nested.filter((u) => /page|team|people|about|company|sitemap\.xml/i.test(u) && !/product|post|blog|news|article|image|video|tag|category/i.test(u));
      out.push(...(await sitemapUrls(fetchPage, wanted.slice(0, 3), depth + 1)));
    }
  }
  return out;
}

export async function crawlCompanySite(websiteUrl: string, options: CrawlOptions = {}): Promise<CrawlResult> {
  const fetchPage = options.fetchPage ?? defaultFetchPage();
  const maxPages = options.maxPages ?? 30;
  const delayMs = options.delayMs ?? 500;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const notes: string[] = [];
  const result: CrawlResult = {
    startUrl: websiteUrl,
    finalUrl: null,
    domain: null,
    ownRoots: [],
    homeStatus: 0,
    robotsBlocksAll: false,
    pagesVisited: [],
    emails: [],
    people: [],
    linkedIn: [],
    notes,
  };

  let start: URL;
  try {
    start = new URL(/^https?:\/\//i.test(websiteUrl) ? websiteUrl : `https://${websiteUrl}`);
  } catch {
    notes.push("invalid website URL");
    return result;
  }
  let home = await fetchPage(start.href);
  if (!home.body && start.protocol === "http:") home = await fetchPage(start.href.replace(/^http:/, "https:"));
  if (!home.body && !/^www\./.test(start.hostname)) home = await fetchPage(`${start.protocol}//www.${start.host}${start.pathname}`);
  result.homeStatus = home.status;
  if (!home.body) {
    notes.push(`homepage unavailable (${home.status || home.error || "no response"})`);
    return result;
  }
  const finalUrl = new URL(home.url || start.href);
  result.finalUrl = finalUrl.href;
  const root = rootOf(finalUrl.hostname);
  result.domain = root;
  result.ownRoots = Array.from(new Set([root, rootOf(start.hostname), ...(options.extraOwnDomains ?? []).map(rootOf)]));
  const origin = finalUrl.origin;

  const robots = parseRobots((await fetchPage(origin + "/robots.txt")).body);
  result.robotsBlocksAll = robots.blocksAll;
  if (robots.blocksAll) notes.push("robots.txt disallows crawling; homepage only");

  const candidates = new Map<string, { url: string; score: number }>();
  const addCandidate = (url: string, text = "") => {
    try {
      const x = new URL(url);
      if (!result.ownRoots.includes(rootOf(x.hostname))) return;
      const key = x.origin + x.pathname.replace(/\/$/, "");
      const score = pageScore(url, text);
      if (score < 0) return;
      if ((candidates.get(key)?.score ?? -1) < score) candidates.set(key, { url: x.href.split("#")[0], score });
    } catch {
      /* ignore */
    }
  };

  if (!robots.blocksAll) {
    const fromSitemap = await sitemapUrls(fetchPage, robots.sitemaps.length ? robots.sitemaps : [origin + "/sitemap.xml", origin + "/sitemap_index.xml"]);
    fromSitemap.forEach((u) => addCandidate(u));
    for (const p of ["/contact", "/contact-us", "/about", "/about-us", "/team", "/our-team", "/leadership", "/management", "/impressum", "/imprint", "/privacy-policy"]) addCandidate(origin + p);
  }

  const seen = new Set<string>();
  const ingest = (page: { url: string; body: string }) => {
    result.pagesVisited.push(page.url);
    for (const e of harvestEmails(page.body, result.ownRoots)) {
      const prior = result.emails.find((x) => x.email === e.email);
      if (!prior) result.emails.push({ ...e, sourceUrl: page.url });
      else if (!prior.fullName && e.fullName) Object.assign(prior, { ...e, sourceUrl: page.url });
    }
    for (const p of jsonLdPeople(page.body)) result.people.push({ ...p, sourceUrl: page.url });
    for (const l of linkedInLinks(page.body)) if (!result.linkedIn.some((x) => x.url === l.url)) result.linkedIn.push({ ...l, sourceUrl: page.url });
    for (const a of anchors(page.body, page.url)) addCandidate(a.url, a.text);
  };

  seen.add(finalUrl.origin + finalUrl.pathname.replace(/\/$/, ""));
  ingest({ url: finalUrl.href, body: home.body });

  while (!robots.blocksAll && result.pagesVisited.length < maxPages) {
    const next = Array.from(candidates.entries()).filter(([k]) => !seen.has(k)).sort((a, b) => b[1].score - a[1].score)[0];
    if (!next) break;
    seen.add(next[0]);
    if (!robots.allowed(next[1].url)) continue;
    await sleep(delayMs);
    const page = await fetchPage(next[1].url);
    if (page.body) ingest({ url: page.url || next[1].url, body: page.body });
  }
  return result;
}
