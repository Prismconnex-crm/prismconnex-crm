-- Conditional (graph) sequences. Additive only: existing sequences, recipients,
-- attempts and suppressions are not modified. Linear sequences keep their
-- dispatcher; graph recipients are the ones with a pinned "version".
-- Apply only after administrator approval: npx prisma migrate deploy

ALTER TABLE "SequenceRecipient"
  ADD COLUMN IF NOT EXISTS "cursor" TEXT,
  ADD COLUMN IF NOT EXISTS "version" INTEGER,
  ADD COLUMN IF NOT EXISTS "enrollment" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "context" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "endedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "SequenceRecipient_graph_due_idx"
  ON "SequenceRecipient"("status", "nextAt") WHERE "version" IS NOT NULL;

CREATE TABLE "SequenceVersion" (
  "id" TEXT PRIMARY KEY,
  "sequenceId" TEXT NOT NULL REFERENCES "Sequence"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "graph" JSONB NOT NULL,
  "settings" JSONB NOT NULL DEFAULT '{}',
  "publishedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SequenceVersion_sequence_version_key" ON "SequenceVersion"("sequenceId", "version");

CREATE TABLE "SequenceStepLog" (
  "id" TEXT PRIMARY KEY,
  "recipientId" TEXT NOT NULL REFERENCES "SequenceRecipient"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "workspaceId" TEXT NOT NULL,
  "enrollment" INTEGER NOT NULL DEFAULT 1,
  "nodeId" TEXT NOT NULL,
  "nodeType" TEXT NOT NULL,
  "status" TEXT NOT NULL CHECK ("status" IN ('running','succeeded','skipped','failed','uncertain','branch','waiting','stopped')),
  "message" TEXT,
  "detail" JSONB,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SequenceStepLog_recipient_enrollment_node_key" ON "SequenceStepLog"("recipientId", "enrollment", "nodeId");
CREATE INDEX "SequenceStepLog_workspace_created_idx" ON "SequenceStepLog"("workspaceId", "createdAt" DESC);
CREATE INDEX "SequenceStepLog_sent_idx" ON "SequenceStepLog"("nodeType", "status", "updatedAt");

ALTER TABLE "SequenceVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SequenceStepLog" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "SequenceVersion", "SequenceStepLog" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "SequenceVersion", "SequenceStepLog" FROM authenticated;
  END IF;
END $$;
