import { prisma } from "@/lib/db/prisma";
import { isLocationEnrichmentEvent, JOB_STATUSES, summarizeLocations } from "@/lib/exhibitors/locations";

/**
 * Read side of the Other Location tab. Writes come only from
 * scripts/enrich-exhibitor-locations.mjs (bulk) and the admin PATCH route.
 */

export type LocationDto = {
  id: string;
  officeName: string | null;
  officeType: string;
  region: string | null;
  state: string | null;
  city: string | null;
  country: string | null;
  streetAddress: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  sourceName: string;
  sourceUrl: string;
  officialWebsite: string | null;
  fetchedAt: string;
  verificationStatus: string;
  confidenceScore: number;
  evidence: string[];
  updatedAt: string;
};

type LocationRow = Awaited<ReturnType<typeof prisma.exhibitorLocation.findFirstOrThrow>>;

export function toLocationDto(row: LocationRow): LocationDto {
  return {
    id: row.id,
    officeName: row.officeName,
    officeType: row.officeType,
    region: row.region,
    state: row.state,
    city: row.city,
    country: row.country,
    streetAddress: row.streetAddress,
    addressLine2: row.addressLine2,
    postalCode: row.postalCode,
    latitude: row.latitude,
    longitude: row.longitude,
    sourceName: row.sourceName,
    sourceUrl: row.sourceUrl,
    officialWebsite: row.officialWebsite,
    fetchedAt: row.fetchedAt.toISOString(),
    verificationStatus: row.verificationStatus,
    confidenceScore: row.confidenceScore,
    evidence: row.evidence,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Headquarters first, then by confidence. */
const TYPE_ORDER = ["HEADQUARTERS", "REGIONAL_OFFICE", "BRANCH_OFFICE", "SALES_OFFICE", "MANUFACTURING", "OTHER", "UNCLASSIFIED"];

export async function getExhibitorLocations(exhibitorId: string) {
  const exhibitor = await prisma.eventExhibitor.findUnique({
    where: { id: exhibitorId },
    select: { id: true, eventSlug: true, websiteUrl: true },
  });
  if (!exhibitor) return null;

  const eligible = isLocationEnrichmentEvent(exhibitor.eventSlug);
  if (!eligible) {
    // Not fetched for this event by design — the UI shows "pending import".
    return { eligible, importStatus: "NOT_IMPORTED" as const, job: null, locations: [], summary: summarizeLocations([]) };
  }

  const [job, rows] = await Promise.all([
    prisma.exhibitorLocationJob.findUnique({ where: { exhibitorId } }),
    prisma.exhibitorLocation.findMany({ where: { exhibitorId } }),
  ]);
  rows.sort(
    (a, b) => TYPE_ORDER.indexOf(a.officeType) - TYPE_ORDER.indexOf(b.officeType) || b.confidenceScore - a.confidenceScore
  );
  const locations = rows.map(toLocationDto);
  return {
    eligible,
    importStatus: (job?.status ?? "PENDING") as (typeof JOB_STATUSES)[number],
    job: job
      ? {
          status: job.status,
          attempts: job.attempts,
          lastError: job.lastError,
          pagesChecked: job.pagesChecked,
          contactPageUrl: job.contactPageUrl,
          finishedAt: job.finishedAt?.toISOString() ?? null,
        }
      : null,
    officialWebsite: exhibitor.websiteUrl,
    locations,
    summary: summarizeLocations(locations),
  };
}

export async function getLocationProgress(eventSlug: string) {
  const [eligible, groups, locations] = await Promise.all([
    prisma.eventExhibitor.count({ where: { eventSlug } }),
    prisma.exhibitorLocationJob.groupBy({ by: ["status"], where: { eventSlug }, _count: true }),
    prisma.exhibitorLocation.count({ where: { eventSlug } }),
  ]);
  const counts: Record<string, number> = Object.fromEntries(JOB_STATUSES.map((status) => [status, 0]));
  for (const group of groups) counts[group.status] = group._count;
  const tracked = Object.values(counts).reduce((sum, n) => sum + n, 0);
  counts.PENDING += eligible - tracked;
  return {
    eventSlug,
    enrichmentEnabled: isLocationEnrichmentEvent(eventSlug),
    eligible,
    counts,
    locationRecords: locations,
    reconciles: Object.values(counts).reduce((sum, n) => sum + n, 0) === eligible,
  };
}
