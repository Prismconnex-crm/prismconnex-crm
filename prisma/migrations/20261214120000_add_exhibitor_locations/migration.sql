-- Other Location tab: office addresses read from each exhibitor's own website,
-- plus per-exhibitor import progress. Additive only; no existing table changes.
CREATE TABLE "ExhibitorLocation" (
    "id" TEXT NOT NULL,
    "exhibitorId" TEXT NOT NULL,
    "eventSlug" TEXT NOT NULL,
    "companyId" TEXT,
    "officeName" TEXT,
    "officeType" TEXT NOT NULL,
    "region" TEXT,
    "state" TEXT,
    "city" TEXT,
    "country" TEXT,
    "streetAddress" TEXT,
    "addressLine2" TEXT,
    "postalCode" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "sourceName" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "officialWebsite" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "verificationStatus" TEXT NOT NULL,
    "confidenceScore" INTEGER NOT NULL,
    "evidence" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExhibitorLocation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ExhibitorLocationJob" (
    "exhibitorId" TEXT NOT NULL,
    "eventSlug" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "pagesChecked" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "contactPageUrl" TEXT,
    "locationsFound" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExhibitorLocationJob_pkey" PRIMARY KEY ("exhibitorId")
);

CREATE UNIQUE INDEX "ExhibitorLocation_exhibitorId_dedupeKey_key" ON "ExhibitorLocation"("exhibitorId", "dedupeKey");
CREATE INDEX "ExhibitorLocation_exhibitorId_idx" ON "ExhibitorLocation"("exhibitorId");
CREATE INDEX "ExhibitorLocation_eventSlug_idx" ON "ExhibitorLocation"("eventSlug");
CREATE INDEX "ExhibitorLocationJob_eventSlug_status_idx" ON "ExhibitorLocationJob"("eventSlug", "status");

ALTER TABLE "ExhibitorLocation" ADD CONSTRAINT "ExhibitorLocation_exhibitorId_fkey" FOREIGN KEY ("exhibitorId") REFERENCES "EventExhibitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExhibitorLocationJob" ADD CONSTRAINT "ExhibitorLocationJob_exhibitorId_fkey" FOREIGN KEY ("exhibitorId") REFERENCES "EventExhibitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
