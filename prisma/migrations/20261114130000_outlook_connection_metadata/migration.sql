-- Outlook account identity and per-capability successful sync timestamps.
-- Additive only: preserve every existing IntegrationConnection row and index.
ALTER TABLE "IntegrationConnection"
    ADD COLUMN IF NOT EXISTS "accountId" TEXT,
    ADD COLUMN IF NOT EXISTS "lastMailSyncAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "lastCalendarSyncAt" TIMESTAMP(3);
