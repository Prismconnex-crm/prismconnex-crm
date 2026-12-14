CREATE TABLE "WorkspaceCalendarEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkspaceCalendarEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorkspaceCalendarEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceCalendarEvent_range_check" CHECK ("endAt" > "startAt")
);
CREATE INDEX "WorkspaceCalendarEvent_workspaceId_startAt_idx" ON "WorkspaceCalendarEvent"("workspaceId", "startAt");
-- Access is through authenticated, tenant-scoped server routes only.
ALTER TABLE "WorkspaceCalendarEvent" ENABLE ROW LEVEL SECURITY;
