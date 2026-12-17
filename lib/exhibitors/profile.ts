import { prisma } from "@/lib/db/prisma";
import { alwaysShowCompanyIcon, alwaysShowContactIcons, getCompanyContacts, type CompanyContact } from "@/lib/companies/company-contacts";
import { prospeoTargetFor } from "@/lib/prospeo/pilot";
import { listStoredExhibitorContacts } from "@/lib/contact-discovery/people-store";
import { findShowEventsBySlug } from "@/lib/find-shows/catalog";
import { ContactRevealService } from "@/services/contact-reveal.service";
import { contactListKey } from "@/lib/contact-lists/contact-key";


/**
 * One exhibitor, plus the DiscoveryCompany row that is the same organisation.
 *
 * Backs the BETT exhibitor profile on the Companies page. The exhibitor record
 * carries everything the show's own directory published (named contact, job
 * title, LinkedIn, stand, phone), plus the firmographics the directory never
 * had — founded and employee range, read from the company's own website by
 * scripts/enrich-exhibitor-firmographics.mjs. The matched company row is the
 * fallback for those two, and the only source for headquarters and region.
 * Either half may be missing, and the UI says "Not available" rather than
 * inventing a value.
 *
 * Matching is domain-first and name-second, deliberately in that order: two
 * companies can share a trading name, but a registered domain is unique. The
 * name fallback is lower-cased and stripped of punctuation and the usual
 * suffixes, because a directory writes "ClassVR Ltd." where the dataset holds
 * "ClassVR".
 *
 * Not tenant-scoped, matching /api/exhibitors and /api/companies — both read
 * shared reference data rather than workspace data. Signed-in users only, like
 * /api/exhibitors: the record carries the directory's named contact.
 */

/** Bare host, lower-case, no scheme/www/trailing slash — the shape DiscoveryCompany.domain is stored in. */
function domainOf(url: string | null): string | null {
  if (!url) return null;
  const bare = url
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/[/?#].*$/, "")
    .toLowerCase();
  return bare || null;
}

/** Company suffixes a directory appends but the dataset usually omits. */
const NAME_SUFFIXES =
  /\b(ltd|limited|llc|inc|incorporated|corp|corporation|plc|gmbh|bv|nv|ab|as|sa|srl|spa|pty|pte|co|company|group|holdings|international)\b/g;

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(NAME_SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

const BETT_SLUG = "bett-show-london-2027-01-20";

/**
 * The show this exhibitor record belongs to, as the profile's trade-show banner,
 * exhibitor record and Events tab state it. Read from the Find Shows catalog by
 * slug, so every event's exhibitors get their own show rather than BETT's.
 * BETT keeps its established wording ("BETT 2027", bettshow.com).
 */
function eventSummary(slug: string, directoryUrl: string | null) {
  const exhibitorsHref = `/app/events/${slug}?tab=Exhibitors&page=1&pageSize=24`;
  if (slug === BETT_SLUG) {
    return { slug, label: "BETT 2027", location: "London, United Kingdom", dates: "20 - 22 Jan 2027", directoryDomain: "bettshow.com", exhibitorsHref };
  }
  const event = findShowEventsBySlug[slug];
  const directoryDomain = domainOf(directoryUrl) ?? domainOf(event?.website ?? null);
  if (!event) {
    return { slug, label: null, location: null, dates: null, directoryDomain, exhibitorsHref };
  }
  const year = event.startDate?.slice(0, 4);
  const label = year && !event.name.includes(year) ? `${event.name} ${year}` : event.name;
  const location = [event.city, event.country && event.country !== "Unknown" ? event.country : null].filter(Boolean).join(", ") || null;
  return { slug, label, location, dates: event.displayDate || null, directoryDomain, exhibitorsHref };
}

type CompanyMatch = {
  id: string;
  name: string;
  founded: string | null;
  employeeRange: string | null;
  headquarters: string | null;
  region: string | null;
  category: string | null;
  description: string | null;
  domain: string | null;
  tags: string | null;
};

export type ExhibitorProfileViewer = { workspaceId: string; userId: string | null } | null;

/**
 * Loads one exhibitor profile as /api/exhibitors/[id] returns it, or null when
 * the id is unknown. Contact emails are masked for `viewer` (see
 * ContactRevealService), so every caller — the route and the AI Copilot's
 * get_company_profile tool — applies the same reveal rules.
 */
export async function loadExhibitorProfile(id: string, viewer: ExhibitorProfileViewer) {
  const exhibitor = await prisma.eventExhibitor.findUnique({
    where: { id },
  });

  if (!exhibitor) return null;

  const domain = domainOf(exhibitor.websiteUrl);
  let company: CompanyMatch | null = null;

  if (domain) {
    const byDomain = await prisma.$queryRawUnsafe<CompanyMatch[]>(
      `SELECT id, name, founded, "employeeRange", headquarters, region, category,
              description, domain, tags
       FROM "DiscoveryCompany"
       WHERE lower(domain) = $1
       LIMIT 1`,
      domain
    );
    company = byDomain[0] ?? null;
  }

  if (!company) {
    // Name fallback. The comparison is normalised on both sides, so it runs
    // over candidates the indexed prefix narrowed down rather than the whole
    // table — a normalised expression could not use an index.
    const normalized = normalizeName(exhibitor.companyName);
    const prefix = exhibitor.companyName.trim().toLowerCase().slice(0, 4);
    if (normalized && prefix) {
      const upperBound =
        prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
      const candidates = await prisma.$queryRawUnsafe<CompanyMatch[]>(
        `SELECT id, name, founded, "employeeRange", headquarters, region, category,
                description, domain, tags
         FROM "DiscoveryCompany"
         WHERE lower(name) ~>=~ $1 AND lower(name) ~<~ $2
         LIMIT 200`,
        prefix,
        upperBound
      );
      company = candidates.find((row) => normalizeName(row.name) === normalized) ?? null;
    }
  }

  // People stored in the ExhibitorContact table for this exhibitor, from every
  // source (Prospeo, website discovery, public web). getCompanyContacts merges
  // them with the contact file and the directory contact, so one person is
  // never listed twice.
  const storedContacts: CompanyContact[] = await listStoredExhibitorContacts(exhibitor.id);

  const contacts = getCompanyContacts(domain, exhibitor, storedContacts);

  // Third-party emails are masked per viewer until unlocked (paywall). The
  // raw addresses above are used only server-side, e.g. to merge duplicates.
  const protect = await ContactRevealService.protector(viewer, [
    exhibitor.email,
    ...(contacts ?? []).map((contact) => contact.email),
  ]);
  const contactViews = contacts?.map((contact) => ({
    ...contact,
    email: protect(contact.email),
    ...(contact.messagingUrl?.toLowerCase().startsWith("mailto:")
      ? { messagingUrl: null, mailtoMessaging: true }
      : { messagingUrl: contact.messagingUrl ?? null }),
    // Derived from the raw email server-side; the key reveals nothing about it.
    listKey: contactListKey(contact, exhibitor.companyName),
  })) ?? null;

  return {
    event: eventSummary(exhibitor.eventSlug, exhibitor.sourceDirectoryUrl),
    exhibitor: {
      id: exhibitor.id,
      eventSlug: exhibitor.eventSlug,
      name: exhibitor.companyName,
      logoUrl: exhibitor.logoUrl,
      stand: exhibitor.standNumber,
      website: exhibitor.websiteUrl,
      country: exhibitor.country,
      phone: exhibitor.phone,
      email: protect(exhibitor.email),
      firstName: exhibitor.firstName,
      lastName: exhibitor.lastName,
      designation: exhibitor.designation,
      personLinkedInUrl: exhibitor.personLinkedInUrl,
      companyLinkedInUrl: exhibitor.companyLinkedInUrl,
      profileUrl: exhibitor.sourceDetailUrl,
      directoryUrl: exhibitor.sourceDirectoryUrl,
      description: exhibitor.description,
      descriptionSource: exhibitor.descriptionSource,
      // The sector the company actually works in, classified from its own
      // website. Separate from company.category, which for these rows is the
      // import bucket "trade show events".
      industry: exhibitor.industry,
      industryEvidence: exhibitor.industryEvidence,
      industrySource: exhibitor.industrySource,
      // Firmographics read from the company's own site. Sent separately from
      // `company` because they are a different claim: these are what the
      // company publishes about itself, where company.founded would be what
      // the discovery dataset holds. The profile prefers these and says so.
      founded: exhibitor.founded,
      employeeRange: exhibitor.employeeRange,
      // Exact headcount when a source stated one number (filed accounts,
      // Wikidata, the company's own site); the profile shows it over the range.
      employeeCount: exhibitor.employeeCount,
      firmographicsEvidence: exhibitor.firmographicsEvidence,
      firmographicsSource: exhibitor.firmographicsSource,
    },
    // Imported contact list for this company (People table), or null when
    // none was imported — the profile then shows the directory contact card.
    contacts: contactViews,
    // Prospeo pilot: the People tab offers "Fetch from Prospeo" only here.
    prospeoEnabled: !!prospeoTargetFor(exhibitor.id),
    // Show LinkedIn + paper-plane on every row, inert where no URL exists.
    contactIconsAlways: alwaysShowContactIcons(domain, exhibitor.companyName, exhibitor.id, exhibitor.eventSlug),
    // Same for the Company LinkedIn logo.
    companyIconAlways: alwaysShowCompanyIcon(exhibitor.eventSlug),
    company,
    matchedBy: company ? (domain && company.domain?.toLowerCase() === domain ? "domain" : "name") : null,
  };
}

export type ExhibitorProfile = NonNullable<Awaited<ReturnType<typeof loadExhibitorProfile>>>;
