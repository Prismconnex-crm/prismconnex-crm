/**
 * Reads an event's official website for the About tab: the event's own page and up to four pages it links
 * to (about, why visit, who attends, themes, sectors). One event at a time, on demand — never the catalog.
 *
 * The page must be about this event. A portfolio home page ("Bett UK / Bett Asia / Bett Brasil") is followed
 * to the edition it dates like ours; a site that also carries other catalog events must name this one, and
 * its city or dates when sister editions exist. Otherwise nothing is read. robots.txt is honoured.
 */
import { parseRobots, robotsAllows } from '@/lib/exhibitors/locations';
import { hasOfficialAbout, mergeAbout, metaDescription, readAboutPage, type OfficialAbout } from './event-about';
import { cleanUrl, defaultTimingFetcher, isTransientFetchFailure, type TimingFetcher } from './event-timing-discovery';
import { findDateMentions, inEdition } from './event-timing-parse';
import { editionProfile, pageHeadline, pageText, readEvidence, siteKey, websiteDomain, type FloorPlanEvent } from './floor-plan';
import { ancestors, descendants, parseHtml, textOf } from './html-tree';

export type AboutInput = FloorPlanEvent & {
  endDate: string;
  website: string | null;
  /** Whether other shows in the catalog use the same website. */
  sharedSite: boolean;
};

export type AboutDiscovery = {
  about: OfficialAbout;
  sources: string[];
  checkedAt: string;
  /** The website was read and is about another event, so nothing else stored from it describes this one either. */
  otherEvent?: boolean;
};

/** The site could not be read (down, refused, timed out): says nothing about what it publishes, so is not cached. */
export class AboutFetchError extends Error {
  name = 'AboutFetchError';
  /** What the pages that did answer say: worth showing now, but not worth keeping for a week. */
  constructor(message: string, readonly partial: AboutDiscovery | null = null) {
    super(message);
  }
}

const MAX_SUBPAGES = 4;
const BUDGET_MS = 14_000;
const REQUEST_MS = 7_000;
const MAX_BYTES = 3_000_000;

export type AboutLink = { url: URL; label: string; dates: string[] };

export function pageLinks(html: string, pageUrl: string): AboutLink[] {
  return descendants(parseHtml(html)).flatMap((node) => {
    if (node.tag !== 'a' || !node.attrs.href) return [];
    let url: URL;
    try {
      url = new URL(node.attrs.href, pageUrl);
    } catch {
      return [];
    }
    if (!/^https?:$/.test(url.protocol) || /\.(?:pdf|jpe?g|png|zip|docx?|xlsx?)$/i.test(url.pathname)) return [];
    url.hash = '';
    // The dates printed with the link: in it, or in the smallest card around it that prints any.
    let dates: string[] = [];
    for (const around of [node, ...ancestors(node).slice(0, 5)]) {
      const text = textOf(around);
      if (text.length > 600) break;
      dates = findDateMentions(text)
        .filter((mention) => mention.hasYear)
        .flatMap((mention) => mention.dates);
      if (dates.length) break;
    }
    return [{ url, label: textOf(node), dates }];
  });
}

const NOT_EDITION_HOME = /regist|ticket|login|sign-?in|book|news|blog|press|hotel|agenda|exhibitor/i;

/** On a home page listing several dated editions, the link to ours — on this organizer's own site only. */
export function editionLink(links: AboutLink[], pageUrl: string, edition: { startDate: string; endDate: string }): string | null {
  const here = new URL(pageUrl);
  const elsewhere = links.filter(
    ({ url, dates }) => dates.length > 0 && siteKey(url.href) === siteKey(pageUrl) && (url.host !== here.host || url.pathname !== here.pathname)
  );
  const dated = (link: AboutLink) => link.dates.some((date) => inEdition(date, { ...edition }));
  const ours = elsewhere.filter(dated);
  if (!ours.length || ours.length === elsewhere.length) return null;
  const home = ours
    .filter(({ url }) => !NOT_EDITION_HOME.test(`${url.host}${url.pathname}`))
    .sort((left, right) => left.url.pathname.length - right.url.pathname.length)[0];
  return home?.url.href ?? null;
}

const SUBPAGES: RegExp[] = [
  /\bwho (?:should|attends?|visits?|will|you ll)\b|\b(?:visitor|attendee|audience|delegate) profiles?\b|\bwho s attending\b/,
  /\bwhy (?:visit|attend|you should attend)\b|\breasons to (?:visit|attend)\b|\bgeneral attendees?\b/,
  /\b(?:themes|topics|tracks|focus areas)\b/,
  /\b(?:sectors|product categor(?:y|ies)|product groups|exhibit categories|exhibitor profile|scope of exhibits?|exhibition profile|featured sections)\b/,
  /^(?:about(?: us)?|overview|the event|the show)$|\babout (?:the )?(?:event|show|expo|exhibition|conference|fair|summit)\b|\b(?:event|show) overview\b/,
  /\b(?:highlights|what s on|whats on|show features|event features|what to expect)\b/,
];
const NOT_SUBPAGE =
  /\b(?:exhibiting|why exhibit|to exhibit|past|previous|press|news|blog|photos?|gallery|videos?|login|privacy|cookies?|speakers?|travel|careers?|20[0-4]\d)\b/;

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]/g, ' ')
    .replace(new RegExp('[^\\p{L}\\p{N}]+', 'gu'), ' ')
    .trim();

/** The pages worth reading after the event's own, one per subject. `within` keeps a shared site to the event's section. */
export function aboutSubpages(links: AboutLink[], pageUrl: string, edition: { startDate: string }, within: string | null): string[] {
  const here = new URL(pageUrl);
  const year = edition.startDate.slice(0, 4);
  const chosen: string[] = [];
  for (const pattern of SUBPAGES) {
    const link = links.find(({ url, label }) => {
      if (url.host !== here.host || url.pathname === here.pathname || chosen.includes(url.href)) return false;
      if (within && !url.pathname.startsWith(within)) return false;
      const file = url.pathname.split('/').filter(Boolean).pop() ?? '';
      return [wordsOf(label), wordsOf(file.replace(/\.\w+$/, ''))].some(
        (text) => text.length > 0 && text.length <= 60 && pattern.test(text) && !NOT_SUBPAGE.test(text.split(year).join(' '))
      );
    });
    if (link) chosen.push(link.url.href);
    if (chosen.length >= MAX_SUBPAGES) break;
  }
  return chosen;
}

/** The English version a page names for itself, when it is in another language. */
function englishVersion(html: string, pageUrl: string): string | null {
  if (/^en\b/i.test(html.match(/<html[^>]*\blang\s*=\s*["']?([\w-]+)/i)?.[1] ?? 'en')) return null;
  const tag = (html.match(/<link\b[^>]*>/gi) ?? []).find((link) => /hreflang\s*=\s*["']?en\b/i.test(link));
  const href = tag?.match(/\bhref\s*=\s*["']([^"']+)/i)?.[1];
  const link = pageLinks(html, pageUrl).find(({ label }) => /^(?:en|eng|english)$/i.test(label.trim()));
  try {
    const url = href ? new URL(href, pageUrl).href : link?.url.href ?? null;
    return url && siteKey(url) === siteKey(pageUrl) ? url : null;
  } catch {
    return null;
  }
}

/** Whether a page is about this event rather than its organizer, a sister show or another city's edition. */
export function isAboutEvent(html: string, pageUrl: string, input: AboutInput): boolean {
  const profile = editionProfile(input);
  const { host, pathname } = new URL(pageUrl);
  const headline = pageHeadline(html) ?? '';
  const whole = readEvidence(`${headline}\n${pageUrl}\n${pageText(html, 60_000)}`, profile, { long: true });
  if (!input.sharedSite) {
    const domain = (websiteDomain(pageUrl) ?? '').replace(/[^a-z0-9]/g, '');
    return whole.name || whole.city || whole.dates || profile.nameTokens.some((token) => token.length >= 4 && domain.includes(token));
  }
  const title = readEvidence(`${headline}\n${host} ${pathname}`, profile);
  if (!title.name || (title.otherCities.length && !title.city)) return false;
  return profile.otherCities.length ? title.city || whole.dates : true;
}

type Page = { url: string; html: string };

export async function discoverEventAbout(input: AboutInput, fetcher: TimingFetcher = defaultTimingFetcher): Promise<AboutDiscovery> {
  const deadline = Date.now() + BUDGET_MS;
  const result = (about: OfficialAbout, sources: string[]): AboutDiscovery => ({ about, sources, checkedAt: new Date().toISOString() });
  const nothing = () => result(mergeAbout([]), []);
  const otherEvent = (): AboutDiscovery => ({ ...nothing(), otherEvent: true });
  const start = cleanUrl(input.website);
  if (!start) return nothing();

  const robots = new Map<string, string[]>();
  const read = async (url: string): Promise<{ page: Page | null; transient: boolean }> => {
    const left = deadline - Date.now();
    if (left < 500) return { page: null, transient: true };
    const { origin, pathname } = new URL(url);
    let rules = robots.get(origin);
    if (!rules) {
      const answer = await fetcher(`${origin}/robots.txt`, { timeoutMs: Math.min(3_000, left), maxBytes: 100_000 });
      rules = answer.ok && answer.html && !/<html/i.test(answer.html) ? parseRobots(answer.html) : [];
      robots.set(origin, rules);
    }
    if (!robotsAllows(rules, pathname)) return { page: null, transient: false };
    const answer = await fetcher(url, { timeoutMs: Math.max(500, Math.min(REQUEST_MS, deadline - Date.now())), maxBytes: MAX_BYTES });
    if (answer.ok && answer.html) return { page: { url: answer.url, html: answer.html }, transient: false };
    return { page: null, transient: isTransientFetchFailure(answer) };
  };

  const first = await read(start);
  if (!first.page) {
    if (first.transient) throw new AboutFetchError(`could not read ${start}`);
    return nothing();
  }
  let home = first.page;

  const edition = editionLink(pageLinks(home.html, home.url), home.url, input);
  if (edition) {
    // The portfolio page itself describes the organizer's other shows too: without ours, read nothing.
    const { page, transient } = await read(edition);
    if (!page) {
      if (transient) throw new AboutFetchError(`could not read ${edition}`);
      return nothing();
    }
    home = page;
  }
  const english = englishVersion(home.html, home.url);
  if (english) home = (await read(english)).page ?? home;

  // Dates alone do not tell one city's edition from another's on a site that carries many shows.
  if ((!edition || input.sharedSite) && !isAboutEvent(home.html, home.url, input)) return otherEvent();
  // An address that now leads to a different website may have been handed to a sister show in another city.
  if (siteKey(home.url) !== siteKey(start)) {
    const evidence = readEvidence(`${pageHeadline(home.html) ?? ''}\n${pageText(home.html, 60_000)}`, editionProfile(input), { long: true });
    if (!evidence.city && !evidence.dates) return otherEvent();
  }

  const homeUrl = new URL(home.url);
  // A shared site's other sections are other shows: stay under this event's own path.
  const within = input.sharedSite && !edition ? homeUrl.pathname.replace(/[^/]*$/, '') : null;
  const pages = [home];
  let missed = false;
  for (const url of aboutSubpages(pageLinks(home.html, home.url), home.url, input, within)) {
    const { page, transient } = await read(url);
    missed = missed || transient;
    if (page && new URL(page.url).host === homeUrl.host) pages.push(page);
  }

  // Subpages answer their own subject better than the home page's teasers, so they come first.
  const readings = [...pages.slice(1), home].map((page) => ({ url: page.url, about: readAboutPage(page.html, input) }));
  const about = mergeAbout(readings.map((reading) => reading.about));
  const sources = readings.filter((reading) => hasOfficialAbout(reading.about)).map((reading) => reading.url);
  if (!about.overview.length) {
    const description = metaDescription(home.html, input);
    if (description) {
      about.overview.push(description);
      if (!sources.includes(home.url)) sources.push(home.url);
    }
  }
  const found = result(about, sources);
  // What a site publishes may only be settled from pages that were all read.
  if (missed) throw new AboutFetchError(`could not read every page of ${home.url}`, hasOfficialAbout(about) ? found : null);
  return found;
}
