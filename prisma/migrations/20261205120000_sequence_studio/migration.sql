-- Additive: preserve all existing sequences, steps, enrollments and email events.
ALTER TABLE "Sequence" ADD COLUMN "config" JSONB;
CREATE TABLE "SequenceRecipient" (
  "id" TEXT PRIMARY KEY, "sequenceId" TEXT NOT NULL REFERENCES "Sequence"("id") ON DELETE CASCADE,
  "workspaceId" TEXT NOT NULL, "data" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active', "stepIndex" INTEGER NOT NULL DEFAULT 0,
  "nextAt" TIMESTAMP(3) NOT NULL, "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "note" TEXT
);
CREATE INDEX "SequenceRecipient_status_nextAt_idx" ON "SequenceRecipient"("status", "nextAt");
CREATE INDEX "SequenceRecipient_sequenceId_idx" ON "SequenceRecipient"("sequenceId");
CREATE UNIQUE INDEX "SequenceRecipient_sequence_email_key" ON "SequenceRecipient"("sequenceId", (lower("data"->>'email')));
CREATE TABLE "SequenceAttempt" (
  "id" TEXT PRIMARY KEY, "recipientId" TEXT NOT NULL REFERENCES "SequenceRecipient"("id") ON DELETE CASCADE,
  "stepIndex" INTEGER NOT NULL, "status" TEXT NOT NULL, "tries" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "note" TEXT
);
CREATE UNIQUE INDEX "SequenceAttempt_recipientId_stepIndex_key" ON "SequenceAttempt"("recipientId", "stepIndex");
CREATE TABLE "SequenceSuppression" (
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "email" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("workspaceId", "email")
);
-- Server-only access, consistent with the other integration tables.
ALTER TABLE "SequenceRecipient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SequenceAttempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SequenceSuppression" ENABLE ROW LEVEL SECURITY;
