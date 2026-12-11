/**
 * Polite crawl of one company's own website for contact details.
 *
 * - robots.txt is fetched first and obeyed (Allow/Disallow with * and $,
 *   Crawl-delay). A robots.txt that cannot be read because the server errors
 *   means the site is skipped, not crawled.
 * - At most `maxPages` HTML pages per site, one request at a time, at least
 *   `minDelayMs` apart (or the site's Crawl-delay, if longer).
 * - Only pages on the company's own registrable domain: homepage, then
 *   contact / team / about / imprint pages linked from it, then a few
 *   conventional paths when the homepage links to none.
 * - The network is injected, so tests run offline.
 */
import { decodeEntities, extractPage, fold, type FoundEmail, type FoundPerson, type FoundPhone } from "@/lib/contact-discovery/extract";
import { registrableDomain } from "@/lib/prospeo/batch";

/** Neutral crawler identity; robots.txt groups for it or for "*" apply. */
export const CRAWLER_TOKEN = "ContactDiscoveryBot";
export const CRAWLER_USER_AGENT = `Mozilla/5.0 (compatible; ${CRAWLER_TOKEN}/1.0)`;

export type FetchResult = { status: number; url: string; contentType: string; body: string };
export type PageFetcher = (url: string, options: { timeoutMs: number; maxBytes: number }) => Promise<FetchResult>;

export const httpPageFetcher: PageFetcher = async (url, { timeoutMs, maxBytes }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": CRAWLER_USER_AGENT, Accept: "text/html,application/xhtml+xml,text/plain;q=0.8", "Accept-Language": "en;q=1, *;q=0.5" },
    });
    const contentType = response.headers.get("content-type") ?? "";
    let body = "";
    if (response.body && /text|html|xml/i.test(contentType || "text")) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        body += decoder.decode(value, { stream: true });
        if (size >= maxBytes) {
          await reader.cancel();
          break;
        }
      }
    }
    return { status: response.status, url: response.url || url, contentType, body };
  } finally {
    clearTimeout(timer);
  }
};

// ---------------------------------------------------------------------------
// robots.txt

export type RobotsRules = { allow: string[]; disallow: string[]; crawlDelaySec: number | null };

/** The group for our token if there is one, else the "*" group. */
export function parseRobots(text: string, token = CRAWLER_TOKEN): RobotsRules {
  type Group = { agents: string[]; allow: string[]; disallow: string[]; delay: number | null };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const match = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [], delay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" && value) current.allow.push(value);
    else if (key === "disallow" && value) current.disallow.push(value);
    else if (key === "crawl-delay" && Number.isFinite(Number(value))) current.delay = Number(value);
  }
  const ours = groups.find((g) => g.agents.some((a) => a !== "*" && token.toLowerCase().includes(a)));
  const any = groups.find((g) => g.agents.includes("*"));
  const group = ours ?? any;
  return group ? { allow: group.allow, disallow: group.disallow, crawlDelaySec: group.delay } : { allow: [], disallow: [], crawlDelaySec: null };
}

function ruleMatches(rule: string, path: string): number {
  const anchored = rule.endsWith("$");
  const pattern = rule
    .replace(/\$$/, "")
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}${anchored ? "$" : ""}`).test(path) ? rule.length : -1;
}

/** Longest matching rule wins; Allow wins a tie. */
export function robotsAllows(rules: RobotsRules, pathAndQuery: string): boolean {
  const allow = Math.max(-1, ...rules.allow.map((rule) => ruleMatches(rule, pathAndQuery)));
  const disallow = Math.max(-1, ...rules.disallow.map((rule) => ruleMatches(rule, pathAndQuery)));
  return disallow < 0 || allow >= disallow;
}

// ---------------------------------------------------------------------------
// Which pages

// Whole words of the path only (so /sampeople/, a product page, is not a team page).
const W = (words: string) => new RegExp(`(?:^|[/_\\-\\s])(?:${words})(?=$|[/_\\-\\s.])`, "i");
const TEAM_PAGE = W("team|teams|our-team|people|our-people|staff|leadership|leadership-team|management-team|our-management|our-board|board-of-directors|directors|who-we-are|meet-the-team|founders|ansprechpartner|equipe|equipo|squadra|mitarbeiter|team-members");
const CONTACT_PAGE = W("contact|contact-us|contactus|kontakt|contatti|contacto|get-in-touch|enquiries|enquiry|reach-us|impressum|imprint|legal-notice|mentions-legales|aviso-legal|offices|locations");
const ABOUT_PAGE = W("about|about-us|aboutus|ueber-uns|uber-uns|a-propos|chi-siamo|nosotros|sobre-nosotros|company|over-ons");
const SKIP_PATH = /\.(pdf|jpe?g|png|gif|svg|webp|zip|docx?|xlsx?|pptx?|mp4|mp3)(\?|$)|\/(wp-login|login|signin|cart|checkout|basket|account|feed|tag|category|author|search)\b|\/(news|blog|press|articles?|insights|case-stud)/i;
const FALLBACK_PATHS = ["/contact", "/contact-us", "/about", "/about-us", "/team", "/our-team"];

export type PageKind = "team" | "contact" | "about";

export function pageKind(url: string, linkText = ""): PageKind | null {
  const path = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return "";
    }
  })();
  // Link text counts only when the whole label names the page ("Our team",
  // "Contact us"), never when a page word merely appears in it ("Learn about…").
  const label = linkText.replace(/\s+/g, " ").trim().toLowerCase();
  const labelKind = /^(meet (the|our) )?(our )?(team|people|leadership( team)?|management team|staff|who we are|ansprechpartner)$/.test(label)
    ? "-team"
    : /^(contact( us)?|get in touch|kontakt|impressum|imprint|contatti|contacto)$/.test(label)
      ? "-contact"
      : /^(about( us)?|about [a-z0-9]+|über uns|ueber uns|a propos|chi siamo|company)$/.test(label) && label.split(" ").length <= 2
        ? "-about"
        : "";
  const text = `${path} ${labelKind}`;
  if (TEAM_PAGE.test(text)) return "team";
  if (CONTACT_PAGE.test(text)) return "contact";
  if (ABOUT_PAGE.test(text)) return "about";
  return null;
}

/** Same-site contact/team/about links from a page, best first. */
export function candidateLinks(html: string, baseUrl: string, domains: string[]): Array<{ url: string; kind: PageKind }> {
  const found = new Map<string, PageKind>();
  for (const match of Array.from(html.matchAll(/<a\b[^>]*\shref\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi))) {
    let url: URL;
    try {
      url = new URL(decodeEntities(match[1]), baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (!domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) continue;
    if (SKIP_PATH.test(url.pathname)) continue;
    url.hash = "";
    url.search = ""; // tracking parameters (?nc2=…, ?utm_…) would make one page look like many
    const kind = pageKind(url.href, match[2].replace(/<[^>]+>/g, " "));
    if (kind && !found.has(url.href)) found.set(url.href, kind);
  }
  const order: Record<PageKind, number> = { team: 0, contact: 1, about: 2 };
  return Array.from(found, ([url, kind]) => ({ url, kind })).sort((a, b) => order[a.kind] - order[b.kind]);
}

// ---------------------------------------------------------------------------
// Site discovery

export type PageLog = { url: string; status: number | null; outcome: "ok" | "robots-disallowed" | "not-html" | "http-error" | "network-error" | "off-domain-redirect"; note?: string };

export type SiteDiscovery = {
  domain: string;
  /** The site redirected to another registrable domain (rebrand or parent); emails on it are accepted and flagged. */
  redirectedTo: string | null;
  robots: "ok" | "none" | "unreadable";
  pages: PageLog[];
  people: FoundPerson[];
  genericEmails: FoundEmail[];
  unattributedEmails: FoundEmail[];
  phones: FoundPhone[];
  protectedEmails: number;
  offDomainEmails: number;
  error: string | null;
};

export type DiscoveryOptions = {
  fetcher?: PageFetcher;
  sleep?: (ms: number) => Promise<void>;
  maxPages?: number;
  minDelayMs?: number;
  /** Never wait longer than this between requests; a site asking for more gets fewer pages. */
  maxDelayMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
};

export async function discoverSite(
  websiteUrl: string,
  domain: string,
  options: DiscoveryOptions & { companyName?: string | null } = {}
): Promise<SiteDiscovery> {
  const fetcher = options.fetcher ?? httpPageFetcher;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let maxPages = options.maxPages ?? 8;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxBytes = options.maxBytes ?? 2_000_000;

  const result: SiteDiscovery = {
    domain,
    redirectedTo: null,
    robots: "none",
    pages: [],
    people: [],
    genericEmails: [],
    unattributedEmails: [],
    phones: [],
    protectedEmails: 0,
    offDomainEmails: 0,
    error: null,
  };

  let start: URL;
  try {
    start = new URL(/^https?:\/\//i.test(websiteUrl) ? websiteUrl : `https://${websiteUrl}`);
  } catch {
    result.error = "Website URL is malformed";
    return result;
  }

  const robotsCache = new Map<string, RobotsRules | null>();
  let delayMs = options.minDelayMs ?? 1500;
  let lastRequest = 0;
  const pace = async () => {
    const wait = lastRequest + delayMs - Date.now();
    if (lastRequest && wait > 0) await sleep(wait);
    lastRequest = Date.now();
  };

  const rulesFor = async (origin: string): Promise<RobotsRules | null> => {
    if (robotsCache.has(origin)) return robotsCache.get(origin)!;
    let rules: RobotsRules | null;
    try {
      await pace();
      const response = await fetcher(`${origin}/robots.txt`, { timeoutMs, maxBytes: 500_000 });
      if (response.status >= 200 && response.status < 300 && !/html/i.test(response.contentType)) {
        rules = parseRobots(response.body);
        result.robots = "ok";
      } else if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        rules = { allow: [], disallow: [], crawlDelaySec: null }; // no robots.txt: everything allowed
      } else if (response.status >= 200 && response.status < 300) {
        rules = { allow: [], disallow: [], crawlDelaySec: null }; // an HTML page served for robots.txt
      } else {
        rules = null;
      }
    } catch {
      rules = null;
    }
    if (rules === null) result.robots = "unreadable";
    if (rules?.crawlDelaySec) {
      const wanted = rules.crawlDelaySec * 1000;
      const cap = options.maxDelayMs ?? 10_000;
      delayMs = Math.max(delayMs, Math.min(wanted, cap));
      if (wanted > cap) maxPages = Math.min(maxPages, 3);
    }
    robotsCache.set(origin, rules);
    return rules;
  };

  const domains = [domain];
  const visited = new Set<string>();
  const merge = (html: string, url: string, kind: PageKind | "home") => {
    const page = extractPage(html, { sourceUrl: url, domains, teamPage: kind === "team" || kind === "about", companyName: options.companyName });
    result.people.push(...page.people);
    result.genericEmails.push(...page.genericEmails);
    result.unattributedEmails.push(...page.unattributedEmails);
    result.phones.push(...page.phones);
    result.protectedEmails += page.protectedEmails;
    result.offDomainEmails += page.offDomainEmails;
  };

  const visit = async (url: string, kind: PageKind | "home"): Promise<FetchResult | null> => {
    const target = new URL(url);
    target.hash = "";
    if (visited.has(target.href)) return null;
    visited.add(target.href);
    const rules = await rulesFor(target.origin);
    if (!rules) {
      result.pages.push({ url: target.href, status: null, outcome: "robots-disallowed", note: "robots.txt unreadable (server error): skipped" });
      return null;
    }
    if (!robotsAllows(rules, target.pathname + target.search)) {
      result.pages.push({ url: target.href, status: null, outcome: "robots-disallowed" });
      return null;
    }
    await pace();
    let response: FetchResult;
    try {
      response = await fetcher(target.href, { timeoutMs, maxBytes });
    } catch (error) {
      result.pages.push({ url: target.href, status: null, outcome: "network-error", note: error instanceof Error ? error.message : String(error) });
      return null;
    }
    const finalHost = (() => {
      try {
        return new URL(response.url).hostname.replace(/^www\./, "").toLowerCase();
      } catch {
        return target.hostname;
      }
    })();
    const finalDomain = registrableDomain(finalHost);
    if (!domains.includes(finalDomain)) {
      if (kind === "home") {
        result.redirectedTo = finalDomain;
        domains.push(finalDomain);
      } else {
        result.pages.push({ url: target.href, status: response.status, outcome: "off-domain-redirect", note: response.url });
        return null;
      }
    }
    if (response.status >= 400) {
      result.pages.push({ url: target.href, status: response.status, outcome: "http-error" });
      return null;
    }
    if (!/html/i.test(response.contentType)) {
      result.pages.push({ url: target.href, status: response.status, outcome: "not-html" });
      return null;
    }
    result.pages.push({ url: response.url || target.href, status: response.status, outcome: "ok" });
    merge(response.body, response.url || target.href, kind);
    return response;
  };

  const home = await visit(start.href, "home");
  if (!home) {
    result.error = result.pages[0]?.note ?? result.pages[0]?.outcome ?? "Homepage could not be fetched";
    return dedupe(result);
  }
  const homeUrl = home.url || start.href;
  const queue = candidateLinks(home.body, homeUrl, domains);
  if (queue.length === 0) {
    const origin = new URL(homeUrl).origin;
    for (const path of FALLBACK_PATHS) {
      const url = `${origin}${path}`;
      queue.push({ url, kind: pageKind(url) ?? "about" });
    }
  }
  for (const next of queue) {
    if (result.pages.filter((page) => page.outcome === "ok").length >= maxPages) break;
    if (result.pages.length >= maxPages * 2) break; // budget includes failed attempts
    const page = await visit(next.url, next.kind);
    // One level deeper from a contact/team page: its own team/contact links.
    if (page && (next.kind === "team" || next.kind === "about")) {
      for (const deeper of candidateLinks(page.body, page.url || next.url, domains)) {
        if (deeper.kind === "team" && !queue.some((q) => q.url === deeper.url)) queue.push(deeper);
      }
    }
  }
  return dedupe(result);
}

/** One entry per person (email, else name), per address and per phone; earliest source kept. */
export function dedupe(result: SiteDiscovery): SiteDiscovery {
  const people = new Map<string, FoundPerson>();
  for (const person of result.people) {
    const nameKey = fold(person.fullName);
    const existing = Array.from(people.values()).find((p) => (person.email && p.email === person.email) || fold(p.fullName) === nameKey);
    if (existing) {
      existing.jobTitle ??= person.jobTitle;
      existing.email ??= person.email;
      existing.linkedInUrl ??= person.linkedInUrl;
      if (existing.evidence === "team-card" && person.evidence !== "team-card") existing.evidence = person.evidence;
      continue;
    }
    people.set(person.email ?? nameKey, { ...person });
  }
  const attributed = new Set(Array.from(people.values()).map((p) => p.email).filter(Boolean));
  const unique = <T extends { sourceUrl: string }>(items: T[], key: (item: T) => string) => {
    const seen = new Map<string, T>();
    for (const item of items) if (!seen.has(key(item))) seen.set(key(item), item);
    return Array.from(seen.values());
  };
  return {
    ...result,
    people: Array.from(people.values()),
    genericEmails: unique(result.genericEmails, (e) => e.email),
    unattributedEmails: unique(result.unattributedEmails, (e) => e.email).filter((e) => !attributed.has(e.email)),
    phones: unique(result.phones, (p) => p.phone.replace(/\D/g, "")),
  };
}
