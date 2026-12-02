# Shared PrismConnex Calendar Implementation Plan

**Goal:** A default PrismConnex Calendar shared with everyone in the current workspace, approved by the user.

**Design:** Store events in a dedicated PostgreSQL table, scoped exclusively by the authenticated workspace. All members can read; existing SALES_REP/ADMIN permissions govern mutations. Reuse calendar views and event dialogs. Keep the built-in source separate from OAuth providers. No account connection required. Guest addresses are recorded only; no automatic invitations or video links.

**Architecture:** Parameterized Prisma raw queries avoid regenerating installed clients while introducing an additive migration. Separate repository, service and authenticated routes. Client merges native events with optional external sources, selects the native calendar by default, and preserves checkbox choices.

**Tech Stack:** Existing Next.js, Prisma/PostgreSQL, Zod, React, Vitest. No dependencies or build.

- [x] Test and implement tenant-scoped storage, permission checks, input validation and CRUD routes.
- [x] Integrate the built-in calendar with selection, event dialogs, sync and Integrations.
- [x] Apply only the new additive migration; run focused tests/lint and browser verification.

Verification: 25 unit/regression tests and focused lint passed. A separate real-database test passed create/read/update/delete and cross-workspace isolation; all fixture data was rolled back. Integrations card was verified in the browser on November 27. Final signed-in calendar visual verification is unavailable on November 30 because the browser is at sign-in.

**Review focus:** Cross-workspace IDs must not read/update/delete; viewers cannot mutate; all-day dates remain dates; no external account still works; hidden native calendar stays hidden after reload; third-party setup failures cannot block native events.
