-- Automation engine (replaces the v1 migration 20261208120000_automation_rules).
-- Its v1 tables were created on the shared database outside Prisma's history, so
-- they are first renamed to "AutomationRuleV1"/"AutomationRunV1" with their rows
-- and indexes kept (nothing is dropped or deleted). After that: new tables plus
-- two nullable columns on "Task".
-- Apply only after administrator approval: npx prisma migrate deploy
-- Trigger and node types are validated in the application (models/automation.ts)
-- so an older build sharing this database is never broken by a new type.

DO $$
DECLARE
  r record;
  renamed text;
BEGIN
  -- Only a v1-shaped table (no "graph" column) is moved aside.
  IF to_regclass('public."AutomationRule"') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'AutomationRule' AND column_name = 'graph'
  ) THEN
    ALTER TABLE "AutomationRule" RENAME TO "AutomationRuleV1";
  END IF;
  IF to_regclass('public."AutomationRun"') IS NOT NULL THEN
    ALTER TABLE "AutomationRun" RENAME TO "AutomationRunV1";
  END IF;
  -- Index (and index-backed constraint) names are schema-wide, so they move too.
  FOR r IN
    SELECT i.relname AS idx, t.relname AS tbl
    FROM pg_index x
    JOIN pg_class i ON i.oid = x.indexrelid
    JOIN pg_class t ON t.oid = x.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname IN ('AutomationRuleV1', 'AutomationRunV1')
  LOOP
    renamed := left(replace(r.idx, left(r.tbl, length(r.tbl) - 2), r.tbl), 63);
    IF renamed <> r.idx AND r.idx NOT LIKE r.tbl || '%' THEN
      EXECUTE format('ALTER INDEX %I RENAME TO %I', r.idx, renamed);
    END IF;
  END LOOP;
END $$;

CREATE TABLE "AutomationRule" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','active','paused','deleted')),
  "trigger" TEXT NOT NULL,
  "graph" JSONB NOT NULL,
  "reentry" JSONB NOT NULL DEFAULT '{"mode":"once"}',
  "meta" JSONB NOT NULL DEFAULT '{}',
  "publishedVersion" INTEGER,
  "publishedById" TEXT,
  "createdById" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("id", "workspaceId")
);
CREATE INDEX "AutomationRule_workspace_trigger_status_idx" ON "AutomationRule"("workspaceId", "trigger", "status");

CREATE TABLE "AutomationRuleVersion" (
  "ruleId" TEXT NOT NULL REFERENCES "AutomationRule"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "graph" JSONB NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("ruleId", "version")
);

CREATE TABLE "AutomationExecution" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "ruleId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "eventKey" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','running','waiting','awaiting_approval','succeeded','failed','skipped','cancelled')),
  "cursor" TEXT,
  "resumeAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "retryable" BOOLEAN NOT NULL DEFAULT false,
  "approvals" JSONB NOT NULL DEFAULT '[]',
  "depth" INTEGER NOT NULL DEFAULT 0,
  "causedBy" JSONB,
  "error" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("ruleId", "workspaceId") REFERENCES "AutomationRule"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AutomationExecution_workspace_rule_event_key" ON "AutomationExecution"("workspaceId", "ruleId", "eventKey");
CREATE INDEX "AutomationExecution_dispatch_idx" ON "AutomationExecution"("status", "resumeAt");
CREATE INDEX "AutomationExecution_workspace_created_idx" ON "AutomationExecution"("workspaceId", "createdAt" DESC);
CREATE INDEX "AutomationExecution_rule_idx" ON "AutomationExecution"("ruleId", "status");

CREATE TABLE "AutomationExecutionLog" (
  "id" TEXT PRIMARY KEY,
  "executionId" TEXT NOT NULL REFERENCES "AutomationExecution"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "nodeId" TEXT NOT NULL,
  "nodeType" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "message" TEXT,
  "detail" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "AutomationExecutionLog_execution_node_key" ON "AutomationExecutionLog"("executionId", "nodeId");

CREATE TABLE "ScheduledJob" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind" TEXT NOT NULL,
  "runAt" TIMESTAMP(3) NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','running','succeeded','failed','cancelled')),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseUntil" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ScheduledJob_dedupeKey_key" ON "ScheduledJob"("dedupeKey");
CREATE INDEX "ScheduledJob_status_runAt_idx" ON "ScheduledJob"("status", "runAt");

ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "leadId" TEXT;
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "source" TEXT;
CREATE INDEX IF NOT EXISTS "Task_workspace_lead_idx" ON "Task"("workspaceId", "leadId");

-- Server-only access, consistent with the other integration tables.
ALTER TABLE "AutomationRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AutomationRuleVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AutomationExecution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AutomationExecutionLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScheduledJob" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "AutomationRule", "AutomationRuleVersion", "AutomationExecution", "AutomationExecutionLog", "ScheduledJob" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "AutomationRule", "AutomationRuleVersion", "AutomationExecution", "AutomationExecutionLog", "ScheduledJob" FROM authenticated;
  END IF;
END $$;
