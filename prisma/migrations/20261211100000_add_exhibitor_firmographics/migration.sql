-- Founding year and employee range for an exhibitor, read from the company's
-- own website. Kept on EventExhibitor rather than written back to
-- DiscoveryCompany: the discovery dataset is shared reference data imported
-- from elsewhere, and a value we derived should not be mixed into it.
--
-- Both are TEXT. "founded" is a year as published ("1998"), and
-- "employeeRange" is one of the buckets DiscoveryCompany.employeeRange
-- already uses ("1-10" … "10001+"), so the two sources read on one scale.
ALTER TABLE "EventExhibitor"
  ADD COLUMN "founded" TEXT,
  ADD COLUMN "employeeRange" TEXT,
  ADD COLUMN "firmographicsEvidence" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "firmographicsSource" TEXT,
  ADD COLUMN "firmographicsCheckedAt" TIMESTAMP(3);
