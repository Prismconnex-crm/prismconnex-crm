/**
 * The contacts table on a listed set of exhibitor profiles only — 4Matrix and AB Studios at BETT Show 2027
 * (components/crm/bett-exhibitor-profile.tsx). Every other exhibitor keeps the original single-contact card.
 *
 * The scope is the exact EventExhibitor row — its id AND its event — never a company-name match, so another
 * "4Matrix" (at another event, or a renamed row) cannot pick the layout up.
 *
 * Two sources, merged into one list:
 *  - the exhibitor row's own named contact (EventExhibitor.firstName/lastName/…), from the show's directory;
 *  - the company's stored contacts (CompanyContact, linked to the matched DiscoveryCompany).
 * The same person in both — same LinkedIn profile, same email, or a LinkedIn profile whose handle is the stored
 * contact's name (a stored contact with no LinkedIn of its own) — is listed once, the stored contact first,
 * with any field it lacks taken from the exhibitor row. Company LinkedIn belongs to the company, so every row
 * shows the exhibitor's companyLinkedInUrl. Nothing is inferred: a field neither source has stays empty.
 */

/** 4Matrix, BETT Show 2027, stand SD20 — the first profile with the contacts table. */
export const CONTACTS_TABLE_EXHIBITOR = {
  id: 'b009fb82-f4f2-41a8-9599-d90267957638',
  eventSlug: 'bett-show-london-2027-01-20',
} as const;

/** AB Studios, BETT Show 2027, stand SM80 — contacts from "AB Studios.xlsx" (scripts/exhibitors/import-ab-studios-contacts.mjs). */
export const AB_STUDIOS_EXHIBITOR = {
  id: '296abc2e-7f4e-4f35-b4d3-07ea6d9cf056',
  eventSlug: 'bett-show-london-2027-01-20',
} as const;

/** Every exhibitor profile that shows the contacts table, each by exact row id and event. */
export const CONTACTS_TABLE_EXHIBITORS: ReadonlyArray<{ id: string; eventSlug: string }> = [
  CONTACTS_TABLE_EXHIBITOR,
  AB_STUDIOS_EXHIBITOR,
];

export function usesContactsTable(exhibitor: { id: string; eventSlug: string } | null | undefined): boolean {
  if (!exhibitor) return false;
  return CONTACTS_TABLE_EXHIBITORS.some((entry) => entry.id === exhibitor.id && entry.eventSlug === exhibitor.eventSlug);
}

/**
 * Verified LinkedIn message links for the envelope icon — 4Matrix contacts only, keyed by CompanyContact.id.
 *
 * Each URL is pasted exactly as a person verified it in a logged-in browser (the message box opened for that
 * contact). Nothing is built from a profile URL, a name or an id. `profile` must equal the contact's stored
 * LinkedIn profile (e.g. "/in/cjsmith87"), so a link filed under the wrong contact never shows for anyone.
 * `premium-required` records that LinkedIn asked for Premium/InMail: the envelope stays disabled and says so.
 * A contact with no entry stays disabled ("not yet verified").
 */
export type LinkedInMessageLink = {
  profile: string;
  status: 'message' | 'premium-required';
  /** Required for status 'message'; an https://www.linkedin.com/messaging/… address. */
  url?: string;
  verifiedAt: string;
};

export const LINKEDIN_MESSAGE_LINKS: Readonly<Record<string, LinkedInMessageLink>> = {
  // cc_4matrix_chris_smith:       { profile: '/in/cjsmith87', status: 'message', url: '…', verifiedAt: 'YYYY-MM-DD' },
  // cc_4matrix_godwin_ngaju:      { profile: '/in/godwin-ngaju-824137b6', … },
  // cc_4matrix_hassan_yaqoob:     { profile: '/in/hassan-yaqoob-6b6b12149', … },
  // cc_4matrix_indrani_gajjarapu: { profile: '/in/indrani-gajjarapu', … },
  // cc_4matrix_joel_spencer:      { profile: '/in/joel-spencer-679246199', … },
  // cc_4matrix_julie_tanner:      { profile: '/in/julie-tanner-1b5702372', … },
};

export type MessageAction =
  | { state: 'available'; url: string }
  | { state: 'premium-required' }
  | { state: 'unverified' };

/** A LinkedIn messaging page address (https, www.linkedin.com, /messaging/…), or null. */
export function safeLinkedInMessageUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'www.linkedin.com') return null;
    if (!/^\/messaging\/./.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** The envelope's state for one stored contact: its own verified entry, checked against its own profile. */
export function messageActionFor(
  contactId: string,
  contactLinkedInUrl: string | null,
  links: Readonly<Record<string, LinkedInMessageLink>> = LINKEDIN_MESSAGE_LINKS
): MessageAction {
  const entry = Object.prototype.hasOwnProperty.call(links, contactId) ? links[contactId] : undefined;
  const profile = linkedInIdentity(contactLinkedInUrl);
  if (!entry || !profile || entry.profile.trim().toLowerCase().replace(/\/+$/, '') !== profile) return { state: 'unverified' };
  if (entry.status === 'premium-required') return { state: 'premium-required' };
  const url = entry.status === 'message' ? safeLinkedInMessageUrl(entry.url) : null;
  return url ? { state: 'available', url } : { state: 'unverified' };
}

export const CONTACT_COLUMNS = [
  'Full Name',
  'Contact LinkedIn',
  'Company',
  'Company LinkedIn',
  'Job Title',
  'Email ID',
  'Mobile Number',
  'Country',
] as const;

export type ContactRow = {
  key: string;
  fullName: string;
  contactLinkedInUrl: string | null;
  /** The envelope icon: a verified message link, a recorded Premium restriction, or not yet verified. */
  message: MessageAction;
  company: string;
  companyLinkedInUrl: string | null;
  jobTitle: string | null;
  email: string | null;
  mobile: string | null;
  /** The person's own country (CompanyContact.location, from the contact source) — never the company's. */
  country: string | null;
};

export type StoredContact = {
  id: string;
  fullName: string;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  /** For the 4Matrix contacts, the country from Prospeo's "Person country". */
  location?: string | null;
  linkedinUrl: string | null;
};

export type ExhibitorContactFields = {
  name: string;
  firstName: string | null;
  lastName: string | null;
  designation: string | null;
  email: string | null;
  personLinkedInUrl: string | null;
  companyLinkedInUrl: string | null;
};

const clean = (value: string | null | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** A LinkedIn address safe to link to (https/http on linkedin.com), or null. */
export function safeLinkedInUrl(raw: string | null | undefined): string | null {
  const value = clean(raw);
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** "/in/cjsmith87" from any LinkedIn host or form (uk.linkedin.com, trailing slash, query) — the identity of a profile. */
export function linkedInIdentity(raw: string | null | undefined): string | null {
  const safe = safeLinkedInUrl(raw);
  if (!safe) return null;
  const match = new URL(safe).pathname.toLowerCase().match(/^\/(in|company)\/([^/]+)/);
  return match ? `/${match[1]}/${decodeURIComponent(match[2])}` : null;
}

const nameSlug = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * True when a LinkedIn profile's handle is this person's name: "/in/zoe-kurtz" for "Zoe Kurtz", optionally with
 * LinkedIn's de-duplicating suffix ("/in/godwin-ngaju-824137b6"). Only a suffix containing a digit counts, so
 * "/in/zoe-kurtz-smith" is not "Zoe Kurtz".
 */
export function profileHandleNames(identity: string | null, fullName: string): boolean {
  if (!identity?.startsWith('/in/')) return false;
  const handle = identity.slice(4);
  const slug = nameSlug(fullName);
  if (!slug) return false;
  if (handle === slug) return true;
  return handle.startsWith(slug + '-') && /^[a-z0-9]*\d[a-z0-9]*$/.test(handle.slice(slug.length + 1));
}

export function buildContactRows(exhibitor: ExhibitorContactFields, stored: StoredContact[]): ContactRow[] {
  const company = exhibitor.name;
  const companyLinkedInUrl = safeLinkedInUrl(exhibitor.companyLinkedInUrl);
  const rows: ContactRow[] = stored
    .filter((contact) => clean(contact.fullName))
    .map((contact) => ({
      key: `stored:${contact.id}`,
      fullName: contact.fullName.trim(),
      contactLinkedInUrl: safeLinkedInUrl(contact.linkedinUrl),
      message: messageActionFor(contact.id, contact.linkedinUrl),
      company,
      companyLinkedInUrl,
      jobTitle: clean(contact.jobTitle),
      email: clean(contact.email),
      mobile: clean(contact.phone),
      country: clean(contact.location),
    }));

  const ownName = [clean(exhibitor.firstName), clean(exhibitor.lastName)].filter(Boolean).join(' ');
  if (ownName || clean(exhibitor.email) || safeLinkedInUrl(exhibitor.personLinkedInUrl)) {
    const ownLinkedIn = linkedInIdentity(exhibitor.personLinkedInUrl);
    const ownEmail = clean(exhibitor.email)?.toLowerCase() ?? null;
    const same = rows.find(
      (row) =>
        (ownLinkedIn && linkedInIdentity(row.contactLinkedInUrl) === ownLinkedIn) ||
        (ownEmail && row.email?.toLowerCase() === ownEmail) ||
        // A stored contact without a LinkedIn of its own, whose name is the exhibitor's LinkedIn handle: the
        // directory may print another surname (AB Studios: "Zoe Ballin" on /in/zoe-kurtz, stored "Zoe Kurtz").
        (!row.contactLinkedInUrl && profileHandleNames(ownLinkedIn, row.fullName))
    );
    if (same) {
      same.jobTitle ??= clean(exhibitor.designation);
      same.email ??= clean(exhibitor.email);
      same.contactLinkedInUrl ??= safeLinkedInUrl(exhibitor.personLinkedInUrl);
    } else {
      rows.unshift({
        key: 'exhibitor',
        fullName: ownName || clean(exhibitor.email) || 'Contact',
        contactLinkedInUrl: safeLinkedInUrl(exhibitor.personLinkedInUrl),
        message: { state: 'unverified' },
        company,
        companyLinkedInUrl,
        jobTitle: clean(exhibitor.designation),
        email: clean(exhibitor.email),
        // The exhibitor row's phone is the company switchboard, not this person's mobile.
        mobile: null,
        country: null,
      });
    }
  }
  return rows;
}
