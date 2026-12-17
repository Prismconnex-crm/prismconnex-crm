/**
 * Finding an exhibitor's official website — the pure rules behind scripts/exhibitors/enrich-websites.mjs.
 *
 * Event-independent. The only source a website is taken from is the exhibitor's own profile on the event's
 * official directory (EventExhibitor.sourceDetailUrl), where the exhibitor or the organiser entered it. A
 * candidate is then checked against the company: the site must answer, and its domain or its homepage title
 * must carry the company's name. Anything short of that is reported for review, never saved automatically —
 * no search engines, no guessed domains.
 *
 * Extractors are chosen by the profile page's markup, not by event, so a future event on the same directory
 * platform needs no code; a new platform needs one extractor here (and a test).
 */

// ---------------------------------------------------------------------------------------------------------
// Directory hosts

export type DirectoryHostRule = {
  /** Host suffix, e.g. "bettshow.com". */
  hostSuffix: string;
  /** robots.txt Crawl-delay, or the politeness gap used for that host. */
  crawlDelayMs: number;
  /** The live profile address, when the stored one redirects elsewhere. */
  profileUrl?: (stored: URL) => string;
  /** Set when the host cannot be read by a server without bypassing bot protection — then it is not fetched. */
  blockedReason?: string;
};

export const DEFAULT_CRAWL_DELAY_MS = 3_000;

export const DIRECTORY_HOST_RULES: DirectoryHostRule[] = [
  {
    // ASP Events (BETT). robots.txt: "Crawl-delay: 30". Stored /solution-providers/exhibitors/<slug> 301s to the
    // listing; the profile lives at /exhibitors/<slug>.
    hostSuffix: 'bettshow.com',
    crawlDelayMs: 30_000,
    profileUrl: (stored) => {
      const slug = stored.pathname.replace(/\/+$/, '').split('/').pop();
      return slug ? `${stored.origin}/exhibitors/${slug}` : stored.href;
    },
  },
  {
    // Map Your Show (AAPEX). Exhibitor pages are allowed by robots.txt, but servers get an empty HTTP 202 bot
    // challenge instead of the page (checked 2026-11-08); getting past it would mean evading bot protection.
    hostSuffix: 'mapyourshow.com',
    crawlDelayMs: 5_000,
    blockedReason: 'Map Your Show answers automated requests with a bot challenge (HTTP 202, empty body)',
  },
];

export function directoryHostRule(url: string): DirectoryHostRule | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  return DIRECTORY_HOST_RULES.find((r) => host === r.hostSuffix || host.endsWith(`.${r.hostSuffix}`)) ?? null;
}

/** The address to fetch for a stored profile URL, or null when it is not a safe http(s) address. */
export function profileFetchUrl(stored: string | null | undefined): string | null {
  const safe = safeHttpUrl(stored);
  if (!safe) return null;
  const rule = directoryHostRule(safe);
  return rule?.profileUrl ? rule.profileUrl(new URL(safe)) : safe;
}

// ---------------------------------------------------------------------------------------------------------
// URLs

export function safeHttpUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(/^www\./i.test(value) ? `http://${value}` : value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password || !url.hostname.includes('.')) return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Hosts that are never a company's own website: social networks, link shorteners, the directory platforms
 * themselves, ticket shops and the organisers' own sites.
 */
const NOT_A_COMPANY_SITE = [
  'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'youtube.com', 'youtu.be', 'tiktok.com',
  'pinterest.com', 'xing.com', 'vimeo.com', 'wa.me', 'whatsapp.com', 't.me', 'bit.ly', 'linktr.ee', 'goo.gl',
  'google.com', 'maps.app.goo.gl', 'apple.com', 'microsoft.com',
  'mapyourshow.com', 'asp.events', 'bettshow.com', 'hyve.group', 'gastmesse.at', 'mzs.at', 'tly.at', 'typekit.net',
  'swapcard.com', 'expocad.com', 'a2zinc.net', 'rxglobal.com', 'easyfairs.com', 'visitcloud.com',
];

function hostOf(url: string) {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
}

export function isCompanySiteCandidate(url: string, directoryUrl?: string | null): boolean {
  const host = hostOf(url);
  if (NOT_A_COMPANY_SITE.some((h) => host === h || host.endsWith(`.${h}`))) return false;
  if (directoryUrl) {
    try {
      if (hostOf(directoryUrl) === host) return false;
    } catch {
      /* ignore */
    }
  }
  return true;
}

/** Stored form: scheme + host + path, without tracking parameters or a fragment. */
export function normalizeWebsite(url: string): string {
  const u = new URL(url);
  u.hash = '';
  for (const key of Array.from(u.searchParams.keys())) {
    if (/^(utm_|fbclid|gclid|mc_|_hs|__hs)/i.test(key)) u.searchParams.delete(key);
  }
  return u.href;
}

// ---------------------------------------------------------------------------------------------------------
// Extraction from a directory profile page

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .trim();

export type ProfileExtractor = { id: string; extract: (html: string) => string | null };

export const PROFILE_EXTRACTORS: ProfileExtractor[] = [
  {
    // ASP Events profile (BETT and other ASP-built shows): the "Visit website" button.
    id: 'asp-events',
    extract: (html) =>
      html.match(/__additional__button__website"[^>]*>\s*<a[^>]+href="([^"]+)"/i)?.[1] ?? null,
  },
  {
    // Messezentrum Salzburg directories (ALLES FÜR DEN GAST and the centre's other fairs): contact box with a
    // "Website" heading followed by the link.
    id: 'mzs-exhibitor-detail',
    extract: (html) => {
      const box = html.match(/exhibitor-detail__contact[\s\S]{0,4000}?<\/section>/i)?.[0];
      return box?.match(/<h2[^>]*>\s*(?:Website|Webseite|Homepage)\s*<\/h2>\s*<p>\s*<a[^>]+href="([^"]+)"/i)?.[1] ?? null;
    },
  },
  {
    // Easyfairs stand pages (Afbouw Vakdagen, AQUA Suisse, Solids …): the stand record the page's widget loads,
    // `window.__WIDGET_STATE__ = {"stand":{…,"websiteUrl":"https://…"}}` — the exhibitor's own field. Only the
    // first websiteUrl after the state's start is read, and only inside that script, so no other record's
    // address can be taken. Read as a JSON string, so "\/" and "&" escapes come out as the URL.
    id: 'easyfairs-widget-state',
    extract: (html) => {
      const start = html.indexOf('window.__WIDGET_STATE__');
      if (start < 0) return null;
      const end = html.indexOf('</script>', start);
      const state = html.slice(start, end < 0 ? undefined : end);
      if (!/^window\.__WIDGET_STATE__\s*=\s*\{\s*"stand"\s*:/.test(state)) return null;
      const literal = state.match(/"websiteUrl"\s*:\s*("(?:[^"\\]|\\.)*")/)?.[1];
      if (!literal) return null;
      try {
        return JSON.parse(literal) as string;
      } catch {
        return null;
      }
    },
  },
  {
    // Elementor "wrapper link" boxes (Australasian Gaming Expo profiles): an empty
    // <a class="eael-wrapper-link-<id>" href="…"> makes the box marked data-eael-wrapper-link="eael-wrapper-link-<id>"
    // clickable. Taken only when that box's own label, icons removed, starts with "Website" — the profile's
    // other boxes (e-mail, phone, LinkedIn) and sponsor banners never qualify.
    id: 'elementor-wrapper-link',
    extract: (html) => {
      for (const match of Array.from(html.matchAll(/<a class="(eael-wrapper-link-[\w-]+)[^"]*"\s+href="(https?:[^"]+)"/gi))) {
        const marker = html.indexOf(`data-eael-wrapper-link="${match[1]}"`);
        if (marker < 0) continue;
        const box = html.slice(html.indexOf('>', marker) + 1, marker + 4000).replace(/<svg[\s\S]*?<\/svg>/gi, '');
        const label = box.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (/^(?:Website|Webseite|Homepage)\b/i.test(label)) return match[2];
      }
      return null;
    },
  },
  {
    // Any directory: a link whose own text says it is the website, or one directly after a "Website" label.
    // The text may be followed by an icon element holding nothing but an <svg> (METALURGIA: "Company website<span
    // class="bt__ar"><svg>…</svg></span>").
    id: 'labelled-website-link',
    extract: (html) =>
      html.match(/<a[^>]+href="(https?:[^"]+)"[^>]*>\s*(?:Visit (?:our )?website|Company website|Website|Webseite|Homepage|Zur Website)\s*(?:<(span|i)\b[^>]*>\s*(?:<svg\b[\s\S]*?<\/svg>\s*)?<\/\2>\s*)?<\/a>/i)?.[1] ??
      html.match(/>\s*(?:Website|Webseite|Homepage|Internet)\s*:?\s*<\/(?:h\d|dt|span|strong|label|th|div)>\s*(?:<[^a][^>]*>\s*){0,3}<a[^>]+href="(https?:[^"]+)"/i)?.[1] ??
      null,
  },
];

/** The company website published on its directory profile, with the extractor that found it. */
export function extractProfileWebsite(html: string, directoryUrl?: string | null): { url: string; extractor: string } | null {
  for (const extractor of PROFILE_EXTRACTORS) {
    const raw = extractor.extract(html);
    const url = raw ? safeHttpUrl(decode(raw)) : null;
    if (url && isCompanySiteCandidate(url, directoryUrl)) return { url: normalizeWebsite(url), extractor: extractor.id };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Matching a website to the company

const LEGAL_AND_FILLER = new Set([
  'gmbh', 'ag', 'kg', 'og', 'eu', 'e', 'u', 'co', 'cokg', 'mbh', 'gesmbh', 'gesellschaft', 'inc', 'incorporated', 'llc',
  'ltd', 'limited', 'plc', 'corp', 'corporation', 'company', 'sa', 'sas', 'sarl', 'srl', 'spa', 'bv', 'nv', 'oy', 'ab',
  'as', 'aps', 'sro', 'kft', 'doo', 'pty', 'pvt', 'the', 'and', 'und', 'of', 'for', 'de', 'la', 'le', 'der', 'die',
  'das', 'by', 'group', 'gruppe', 'international', 'intl', 'holding', 'holdings', 'usa', 'us', 'uk', 'europe',
]);

function fold(s: string) {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
}

/** Distinctive name tokens: lower-cased, accents folded, legal forms and filler words dropped. */
export function nameTokens(companyName: string): string[] {
  return fold(companyName)
    .replace(/&/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !LEGAL_AND_FILLER.has(t));
}

/** "www.11er.at" → "11er"; "shop.acme-tools.co.uk" → "acmetools". */
export function domainLabel(url: string): string {
  const parts = hostOf(url).split('.');
  const secondLevel = parts.length >= 3 && /^(co|com|org|net|ac|gv|or)$/.test(parts[parts.length - 2]);
  const label = parts[parts.length - (secondLevel ? 3 : 2)] ?? parts[0];
  return fold(label).replace(/[^a-z0-9]/g, '');
}

function squash(s: string) {
  return fold(s).replace(/[^a-z0-9]/g, '');
}

export type NameMatch = { matched: boolean; evidence: string | null };

/** Does this website's domain, or its homepage title, carry the company's name? */
export function matchWebsiteToCompany(companyName: string, url: string, homepageTitle?: string | null): NameMatch {
  const tokens = nameTokens(companyName);
  const label = domainLabel(url);
  const joined = tokens.join('');
  // Accept umlauts written either way in the domain ("mueller" or "muller").
  const labelFolded = label;
  const altLabel = label.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');
  const tokensAlt = tokens.map((t) => t.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u'));

  if (joined.length >= 3 && (labelFolded.includes(joined) || altLabel.includes(tokensAlt.join('')) || joined.includes(labelFolded) && labelFolded.length >= 4)) {
    return { matched: true, evidence: `domain "${label}" matches the name` };
  }
  const token = tokens.find((t, i) => t.length >= 4 && (labelFolded.includes(t) || altLabel.includes(tokensAlt[i])));
  if (token) return { matched: true, evidence: `domain "${label}" contains "${token}"` };
  const initials = tokens.map((t) => t[0]).join('');
  if (initials.length >= 3 && label === initials) return { matched: true, evidence: `domain "${label}" is the initials of the name` };

  if (homepageTitle) {
    const title = squash(homepageTitle);
    if (joined.length >= 3 && title.includes(joined)) return { matched: true, evidence: `homepage title "${homepageTitle.trim().slice(0, 80)}" names the company` };
    const inTitle = tokens.find((t) => t.length >= 4 && title.includes(t));
    if (inTitle) return { matched: true, evidence: `homepage title "${homepageTitle.trim().slice(0, 80)}" contains "${inTitle}"` };
  }
  return { matched: false, evidence: null };
}

export function extractHomepageTitle(html: string): string | null {
  const og = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const title = html.match(/<title[^>]*>([\s\S]{1,300}?)<\/title>/i)?.[1];
  const value = [og, title].filter(Boolean).join(' | ');
  return value ? decode(value.replace(/\s+/g, ' ')) : null;
}

// ---------------------------------------------------------------------------------------------------------
// Verdict

export type WebsiteVerdict =
  /** From the official profile, the site answers, and its domain or homepage names the company. Safe to save. */
  | 'verified'
  /** From the official profile, but the name check or the site check failed — a person should look. */
  | 'review'
  /** The official profile was read and publishes no website. */
  | 'none-published'
  /** The official profile could not be read (blocked, gone, unreachable). */
  | 'profile-unavailable';

export type SiteCheck = { reachable: boolean; status: number | null; finalUrl: string | null; title: string | null };

export function judgeWebsite(input: {
  companyName: string;
  candidate: string | null;
  profileRead: boolean;
  site: SiteCheck | null;
  /** Other exhibitors of the same event whose profile names the same site. */
  sharedWith?: string[];
}): { verdict: WebsiteVerdict; reason: string } {
  if (!input.profileRead) return { verdict: 'profile-unavailable', reason: 'official profile could not be read' };
  if (!input.candidate) return { verdict: 'none-published', reason: 'official profile lists no website' };
  if (input.sharedWith?.length) {
    return { verdict: 'review', reason: `same site is listed for ${input.sharedWith.slice(0, 3).join(', ')}` };
  }
  if (!input.site?.reachable) {
    return { verdict: 'review', reason: `site did not answer${input.site?.status ? ` (HTTP ${input.site.status})` : ''}` };
  }
  const direct = matchWebsiteToCompany(input.companyName, input.candidate, input.site.title);
  if (direct.matched) return { verdict: 'verified', reason: direct.evidence! };
  if (input.site.finalUrl) {
    const redirected = matchWebsiteToCompany(input.companyName, input.site.finalUrl, input.site.title);
    if (redirected.matched) return { verdict: 'verified', reason: `${redirected.evidence} (after redirect)` };
  }
  return { verdict: 'review', reason: 'neither the domain nor the homepage title names the company' };
}
