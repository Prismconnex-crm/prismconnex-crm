export {};

/**
 * Tests must never reach the shared Supabase database. Prisma reads `.env` only
 * for variables that are not already set, so pointing both URLs at a closed
 * local port here means a test that forgets to mock a repository fails fast
 * with a connection error instead of reading or writing real data.
 *
 * Opt-in database tests (e.g. RUN_WORKSPACE_CALENDAR_DB_TEST=1) keep the real
 * URLs; set TEST_ALLOW_REAL_DB=1 only for a deliberate, isolated run.
 */
const allowRealDb = process.env.TEST_ALLOW_REAL_DB === '1' || process.env.RUN_WORKSPACE_CALENDAR_DB_TEST === '1';
if (!allowRealDb) {
  const guard = 'postgresql://test-guard:test-guard@127.0.0.1:9/no_real_database_in_tests';
  process.env.DATABASE_URL = guard;
  process.env.DIRECT_URL = guard;
}
