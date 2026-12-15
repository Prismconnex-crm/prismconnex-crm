-- Exact headcount for an exhibitor, stored beside the employeeRange bucket.
-- Filled only when a source states one number (filed accounts at Companies
-- House, Wikidata P1128, or the company's own site); nullable otherwise.
ALTER TABLE "EventExhibitor" ADD COLUMN "employeeCount" INTEGER;
