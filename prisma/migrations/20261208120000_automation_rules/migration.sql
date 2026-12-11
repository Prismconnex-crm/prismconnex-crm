-- Additive workspace automation storage. Apply only after administrator approval.
CREATE TABLE "AutomationRule" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "trigger" TEXT NOT NULL CHECK ("trigger" IN ('lead.created','lead.assigned','lead.follow_up_due')),
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','paused','deleted')),
  "conditions" JSONB NOT NULL DEFAULT '{}',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("workspaceId", "trigger"),
  UNIQUE ("id", "workspaceId")
);
CREATE TABLE "AutomationRun" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "ruleId" TEXT NOT NULL,
  "ruleName" TEXT NOT NULL,
  "ruleRevision" INTEGER NOT NULL,
  "eventKey" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "lead" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','running','succeeded','failed','skipped')),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "result" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("ruleId", "workspaceId") REFERENCES "AutomationRule"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE ("workspaceId", "eventKey")
);
CREATE INDEX "AutomationRun_dispatch_idx" ON "AutomationRun"("status", "updatedAt");
CREATE INDEX "AutomationRun_workspace_created_idx" ON "AutomationRun"("workspaceId", "createdAt");
ALTER TABLE "AutomationRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AutomationRun" ENABLE ROW LEVEL SECURITY;
-- Access is through the server's database role and authenticated tenant-scoped API.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "AutomationRule", "AutomationRun" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "AutomationRule", "AutomationRun" FROM authenticated;
  END IF;
END $$;
