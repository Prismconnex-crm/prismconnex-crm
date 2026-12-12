-- Sequence Studio v2. Additive only: no existing table, column or row changes.
-- Apply only after administrator approval: npx prisma migrate deploy
-- Everything else in v2 (archive, recipient pause, settings, new step types)
-- lives in existing JSONB/text columns and needs no schema change.

-- Scheduler health: one row per dispatcher, written at the start and end of every tick.
CREATE TABLE IF NOT EXISTS "SequenceSchedulerHeartbeat" (
  "name" TEXT PRIMARY KEY,
  "lastStartedAt" TIMESTAMP(3),
  "lastFinishedAt" TIMESTAMP(3),
  "lastSuccessAt" TIMESTAMP(3),
  "lastError" TEXT,
  "lastProcessed" INTEGER,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Recipients tab: search/paging within one sequence, newest activity first.
CREATE INDEX IF NOT EXISTS "SequenceRecipient_sequence_updated_idx"
  ON "SequenceRecipient"("sequenceId", "updatedAt" DESC);

ALTER TABLE "SequenceSchedulerHeartbeat" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "SequenceSchedulerHeartbeat" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "SequenceSchedulerHeartbeat" FROM authenticated;
  END IF;
END $$;
