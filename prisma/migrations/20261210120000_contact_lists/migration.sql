-- Contact lists: "Add to list" on a company's People tab.
-- Additive only: two new tables, nothing existing is altered.

-- CreateTable
CREATE TABLE "ContactList" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContactList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactListMember" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "contactKey" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "company" TEXT,
    "jobTitle" TEXT,
    "exhibitorId" TEXT,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactListMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- One list name per workspace, case-insensitively (nameKey = lower(trim(name))).
CREATE UNIQUE INDEX "ContactList_workspaceId_nameKey_key" ON "ContactList"("workspaceId", "nameKey");

-- CreateIndex
CREATE INDEX "ContactList_workspaceId_createdAt_idx" ON "ContactList"("workspaceId", "createdAt");

-- CreateIndex
-- A contact is on a list at most once: duplicate memberships are impossible.
CREATE UNIQUE INDEX "ContactListMember_listId_contactKey_key" ON "ContactListMember"("listId", "contactKey");

-- CreateIndex
CREATE INDEX "ContactListMember_workspaceId_contactKey_idx" ON "ContactListMember"("workspaceId", "contactKey");

-- AddForeignKey
ALTER TABLE "ContactList" ADD CONSTRAINT "ContactList_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactListMember" ADD CONSTRAINT "ContactListMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactListMember" ADD CONSTRAINT "ContactListMember_listId_fkey" FOREIGN KEY ("listId") REFERENCES "ContactList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security.
-- The app reads and writes these tables only through Prisma as `postgres`
-- (BYPASSRLS), so the Supabase Data API roles get NO policy and NO grant:
-- deny by default. Matches 20260929120000_lock_down_public_tables.
ALTER TABLE "ContactList" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactListMember" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE "ContactList", "ContactListMember" FROM anon, authenticated;
    END IF;
END $$;
