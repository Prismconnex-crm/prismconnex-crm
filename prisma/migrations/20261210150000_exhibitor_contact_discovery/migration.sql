-- Free contact discovery (scripts/contact-discovery): where a contact was read
-- from, what kind of email it has, and whether it still needs enrichment; plus
-- a separate table for company mailboxes (info@, sales@ ...).
--
-- Additive only: three new nullable columns with no default (a metadata-only
-- change, no table rewrite, no value written to any existing row) and one new
-- table. No existing column, row, index or constraint is changed.
--
-- needsEnrichment is deliberately nullable: NULL = "not assessed" for every
-- row created before website discovery (e.g. Prospeo rows, whose emails exist
-- behind a paid reveal), so none is misreported as "has an email / complete".
-- Website discovery sets it explicitly: true = no published personal email.

-- AlterTable
ALTER TABLE "ExhibitorContact" ADD COLUMN     "emailType" TEXT,
ADD COLUMN     "needsEnrichment" BOOLEAN,
ADD COLUMN     "sourcePage" TEXT;

-- CreateTable
CREATE TABLE "ExhibitorCompanyEmail" (
    "id" TEXT NOT NULL,
    "exhibitorId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourcePage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExhibitorCompanyEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExhibitorCompanyEmail_exhibitorId_idx" ON "ExhibitorCompanyEmail"("exhibitorId");

-- CreateIndex
CREATE UNIQUE INDEX "ExhibitorCompanyEmail_exhibitorId_email_key" ON "ExhibitorCompanyEmail"("exhibitorId", "email");

-- Row Level Security for the new table, as for the other app tables: the app
-- uses Prisma as `postgres` (BYPASSRLS); the Supabase Data API roles get no
-- policy and no grant. Matches 20261210120000_contact_lists.
ALTER TABLE "ExhibitorCompanyEmail" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE "ExhibitorCompanyEmail" FROM anon, authenticated;
    END IF;
END $$;
