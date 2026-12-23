/**
 * Verified organizer contact details for the public event page.
 *
 * data/find-shows-organizers.json is a hand-reviewed registry: every value was read on the organizer's own
 * website (or the event's), and `sources` names the page. It is read from disk, so a page view never requests
 * an organizer's site. A value the official sites do not publish stays null and is not displayed; details
 * from EventsEye, or from the automatic EventEnrichment rows, are not official and do not belong here.
 */
import registry from '../../data/find-shows-organizers.json';
import type { FindShowEvent } from '@/types/find-shows';

export type OrganizerOffice = {
  street: string;
  city: string;
  postcode: string | null;
  country: string;
};

export type VerifiedOrganizer = {
  id: string;
  name: string;
  /** How the event catalog spells this organizer. */
  catalogNames: string[];
  /** Sites of the shows the organizer itself lists as its own. */
  eventDomains: string[];
  /** A file under public/, so visitors' browsers never call the organizer's host. */
  logo: string | null;
  office: OrganizerOffice | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  linkedin: string | null;
  contactPage: string | null;
  /** ISO date the values were last read on the official pages. */
  verifiedAt: string;
  /** Field → the official page it was read on. */
  sources: Record<string, string>;
};

/** What the page shows. Only `name` is certain; every other field is null unless verified. */
export type OrganizerDetails = Pick<
  VerifiedOrganizer,
  'name' | 'logo' | 'office' | 'phone' | 'email' | 'website' | 'linkedin' | 'contactPage'
>;

export const verifiedOrganizers: VerifiedOrganizer[] = registry;

function normalizeName(value: string) {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The organizer of an event, or null when the catalog names none.
 *
 * Verified details need both the catalog's organizer name and the event's own site to match the registry.
 * The name alone is not enough: the catalog still credits organizers with shows they no longer run, and
 * those must not show the wrong company's phone number.
 */
export function getEventOrganizer(event: Pick<FindShowEvent, 'organizer' | 'website'>): OrganizerDetails | null {
  const catalogName = event.organizer?.trim();
  if (!catalogName) return null;

  const name = normalizeName(catalogName);
  const host = hostOf(event.website);
  const match = verifiedOrganizers.find(
    (organizer) =>
      organizer.catalogNames.some((candidate) => normalizeName(candidate) === name) &&
      organizer.eventDomains.some((domain) => host === domain || host?.endsWith(`.${domain}`))
  );

  if (!match) {
    return {
      name: catalogName,
      logo: null,
      office: null,
      phone: null,
      email: null,
      website: null,
      linkedin: null,
      contactPage: null,
    };
  }

  const { logo, office, phone, email, website, linkedin, contactPage } = match;
  return { name: match.name, logo, office, phone, email, website, linkedin, contactPage };
}

/** "+44 20 3545 9400" → "tel:+442035459400" */
export function telHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}
