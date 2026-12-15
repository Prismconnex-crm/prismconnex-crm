-- Company search on the Leads page (GET /api/leads/company-search).
--
-- The search matches name, email, website, domain, phone (as typed and as
-- digits), headquarters, region and industry in one ILIKE '%term%'. With no
-- index that is a sequential scan of the whole DiscoveryCompany table,
-- measured at 1.5-3 s per keystroke-debounced query.
--
-- Additive only: no column, row or existing index is touched, and the
-- statement is guarded so a re-run is a no-op.
--
-- The expression MUST stay byte-identical to COMPANY_SEARCH_TEXT in
-- lib/leads/company-search.ts, or the planner ignores this index.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "idx_discovery_lead_search_trgm"
  ON "DiscoveryCompany" USING gin ((coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(website, '') || ' ' || coalesce(domain, '') || ' ' || coalesce(phone, '') || ' ' || regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') || ' ' || coalesce(headquarters, '') || ' ' || coalesce(region, '') || ' ' || coalesce(category, '')) gin_trgm_ops);
