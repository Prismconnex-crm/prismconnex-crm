/**
 * The About tab's official-website content for one event, read when its page is first opened and then kept
 * in Next's data cache, so the site is not asked again for a week. A site that could not be read is not
 * cached as "nothing", nor one read only in part as complete: what was read is shown, and the site is left
 * alone for an hour, then tried on the next visit.
 */
import { unstable_cache } from 'next/cache';
import { findShowEvents, findShowEventsBySlug } from './catalog';
import { AboutFetchError, discoverEventAbout, type AboutDiscovery } from './event-about-discovery';
import { websiteDomain } from './floor-plan';
import type { FindShowEvent } from '@/types/find-shows';

/** Bump on every change to the rules here, in event-about.ts or in event-about-discovery.ts: an answer stored under older rules is otherwise served for a week. */
const ABOUT_RULES_VERSION = 'v4';
const CACHE_SECONDS = 7 * 24 * 60 * 60;
const RETRY_AFTER_MS = 60 * 60 * 1000;

let eventsByDomain: Map<string, FindShowEvent[]> | null = null;

/** Other shows (another name or city, not another year) in the catalog on the same website. */
function siblingsOf(event: FindShowEvent) {
  if (!eventsByDomain) {
    eventsByDomain = new Map();
    for (const item of findShowEvents) {
      const domain = websiteDomain(item.website);
      if (!domain) continue;
      const list = eventsByDomain.get(domain);
      if (list) list.push(item);
      else eventsByDomain.set(domain, [item]);
    }
  }
  const onSite = eventsByDomain.get(websiteDomain(event.website) ?? '') ?? [];
  return onSite.filter((item) => item.name !== event.name || item.city !== event.city);
}

const cachedDiscovery = unstable_cache(
  async (slug: string, website: string): Promise<AboutDiscovery> => {
    const event = findShowEventsBySlug[slug];
    const siblings = siblingsOf(event);
    return discoverEventAbout({
      name: event.name,
      startDate: event.startDate,
      endDate: event.endDate,
      city: event.city,
      country: event.country,
      venue: event.venue,
      website,
      sharedSite: siblings.length > 0,
      otherCities: Array.from(new Set(siblings.map((item) => item.city).filter((city) => city !== event.city))),
    });
  },
  ['find-show-event-about', ABOUT_RULES_VERSION],
  { revalidate: CACHE_SECONDS }
);

const inFlight = new Map<string, Promise<AboutDiscovery | null>>();
const failures = new Map<string, { at: number; partial: AboutDiscovery | null }>();

/** null when there is no official website, or it could not be read now. Never throws. */
export function resolveEventAbout(slug: string, website: string | null): Promise<AboutDiscovery | null> {
  if (!website) return Promise.resolve(null);
  const failure = failures.get(slug);
  if (failure && Date.now() - failure.at < RETRY_AFTER_MS) return Promise.resolve(failure.partial);
  const running = inFlight.get(slug);
  if (running) return running;
  const search = cachedDiscovery(slug, website)
    .catch((error: Error) => {
      console.warn('[find-shows/about]', slug, error.message);
      const partial = error instanceof AboutFetchError ? error.partial : null;
      failures.set(slug, { at: Date.now(), partial });
      return partial;
    })
    .finally(() => inFlight.delete(slug));
  inFlight.set(slug, search);
  return search;
}
