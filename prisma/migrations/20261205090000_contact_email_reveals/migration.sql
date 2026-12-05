-- Contact email reveals: a lifetime free allowance per workspace, plus the set
-- of addresses each workspace has unlocked. See services/contact-reveal.service.ts.

-- AlterTable
ALTER TABLE "WorkspaceCredit" ADD COLUMN "freeRevealsUsed" INTEGER NOT NULL DEFAULT 0;

-- A negative or runaway counter would mean the guard was bypassed; refuse it.
ALTER TABLE "WorkspaceCredit" ADD CONSTRAINT "WorkspaceCredit_freeRevealsUsed_nonneg" CHECK ("freeRevealsUsed" >= 0);

-- CreateTable
CREATE TABLE "UnlockedContact" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT,
    "emailHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnlockedContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UnlockedContact_workspaceId_emailHash_key" ON "UnlockedContact"("workspaceId", "emailHash");

-- AddForeignKey
ALTER TABLE "UnlockedContact" ADD CONSTRAINT "UnlockedContact_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security.
-- The app reads and writes this table only through Prisma as `postgres`
-- (BYPASSRLS), so the Supabase Data API roles get NO policy and NO grant:
-- deny by default. An "own workspace" policy is deliberately absent — any
-- write policy would let a browser holding the anon key insert unlock rows or
-- reset its own counter and skip the paywall. Matches
-- 20260929120000_lock_down_public_tables.
ALTER TABLE "UnlockedContact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkspaceCredit" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE "UnlockedContact", "WorkspaceCredit" FROM anon, authenticated;
    END IF;
END $$;
