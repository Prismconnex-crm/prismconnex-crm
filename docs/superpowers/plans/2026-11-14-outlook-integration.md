# Microsoft Outlook Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add secure Microsoft Outlook mail and calendar management to PrismConnex using the existing Microsoft OAuth and Graph calendar integration.

**Architecture:** Extend the existing per-user Microsoft `IntegrationConnection` with account identity and separate mail/calendar sync timestamps. Reuse OAuth state/PKCE, encryption, token refresh, tenant resolution, and Graph calendar CRUD; add a Graph mail client/service and a CRM mailbox surface linked from Integrations.

**Tech Stack:** Next.js 14 App Router, TypeScript, React, Tailwind, Prisma/PostgreSQL (Supabase), Microsoft identity platform, Microsoft Graph, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-14-outlook-integration-design.md`

## Global Constraints

- Keep Outlook as the calendar source of truth; do not add a local event mirror or bidirectional sync.
- Reuse Microsoft OAuth, PKCE/state validation, encrypted token storage, refresh logic, and Graph calendar CRUD.
- Keep tokens and client secrets on the server; scope all connection access to the authenticated CRM user and workspace.
- Request `Mail.Read` when mail is opened and `Mail.Send` only when the user first sends/replies; never request `Mail.ReadWrite`.
- Preserve existing connection rows and all Google, Zoom, Teams-link, and other integrations. Microsoft disconnect clears tokens and marks the row disconnected instead of deleting it.
- Do not send real email or delete real calendar events during tests.
- Do not reset the database or apply any migration until live migration status and pending migrations are verified.

## Review Focus

- **Supabase migration drift or unrelated pending migration:** run `npx prisma migrate status --schema prisma/schema.prisma` before schema work and again before deployment; block migration deployment if any pre-existing migration is pending or history/schema state is uncertain.
- **A connected calendar-only account opening Mail:** test that `Mail.Read` consent is required before reading and that previously granted calendar scopes remain intact.
- **Microsoft account switching during consent:** test that a callback for a different account ID is rejected without replacing the current encrypted connection.
- **Rotated/revoked Microsoft refresh tokens:** test encrypted token replacement, one retry after Graph 401, and an expired status on `invalid_grant`.
- **Graph continuation URL manipulation:** test that only Microsoft Graph continuation URLs are fetched; reject arbitrary hosts before attaching a bearer token.
- **Workspace/user boundary and disconnect:** test that another CRM user's connection cannot be read or cleared, and that disconnect preserves the row while clearing token material.

---

### Task 1: Confirm database baseline and extend connection metadata

**Files:**
- Modify: `prisma/schema.prisma` (`IntegrationConnection`)
- Create: `prisma/migrations/<timestamp>_outlook_connection_metadata/migration.sql`
- Modify: `models/calendar-integration.ts`
- Modify: `repositories/integration-connection.repository.ts`
- Test: `tests/integration/outlook-connection-metadata.test.ts`
- Test: `tests/integration/integration-connection-repository.test.ts`

**Interfaces:**
- Add nullable `accountId`, `lastMailSyncAt`, and `lastCalendarSyncAt` columns/fields.
- Extend connection upsert/update to save Microsoft account identity, granted scopes, and the two timestamps without changing the unique key.
- Extend the browser DTO with those non-secret fields and `disconnected` status.

- [ ] **Step 1: Verify the live migration baseline read-only.** Run `npx prisma migrate status --schema prisma/schema.prisma`. Record applied and pending migration names. If the command cannot reach/verify Supabase, or pre-existing migrations are pending, stop before any database write and report the blocker.
- [ ] **Step 2: Write failing tests** for nullable metadata defaults, mapping timestamps/account ID into DTOs, and preserving rows for disconnected status.
- [ ] **Step 3: Run the focused test** and confirm it fails for missing metadata behavior.
- [ ] **Step 4: Add Prisma fields and repository/DTO support.** Preserve all current columns, indexes, rows, and uniqueness.
- [ ] **Step 5: Create an additive PostgreSQL migration** with `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`; no delete, reset, rename, or rewrite statements.
- [ ] **Step 6: Run the focused tests and Prisma schema validation.** Expected: metadata tests pass and `npx prisma validate --schema prisma/schema.prisma` succeeds.

### Task 2: Extend Microsoft OAuth for incremental mail consent

**Files:**
- Modify: `lib/integrations/calendar/providers.ts`
- Modify: `lib/integrations/calendar/oauth.ts`
- Modify: `app/api/integrations/calendar/connect` and `app/api/integrations/calendar/callback` route files as needed (use exact existing dynamic route paths)
- Modify: `services/calendar-integration.service.ts`
- Test: `tests/integration/outlook-oauth.test.ts`

**Interfaces:**
- Add an OAuth intent/capability to the existing protected state payload; calendar remains the default intent.
- Add helpers to calculate required/granted capability scopes and request incremental `Mail.Read` or `Mail.Send` without dropping existing scopes.
- Return verified Microsoft `/me` account ID and email from the same provider call; persist rotated tokens encrypted with the existing AES-GCM helper.

- [ ] **Step 1: Write failing tests** for calendar-only default scopes, `Mail.Read` and `Mail.Send` incremental scopes, preserved existing grants, invalid/stale state, mismatched callback user/workspace, and a different Microsoft account being rejected without overwriting the stored connection.
- [ ] **Step 2: Run the OAuth tests** and confirm the new assertions fail.
- [ ] **Step 3: Extend the current Microsoft helpers/callback** to branch on validated intent while retaining the existing callback URL, state cookie protection, PKCE, and calendar default behavior.
- [ ] **Step 4: Test existing calendar scope generation and error mapping** to confirm no regression, then run the OAuth tests.

### Task 3: Add the server-only Microsoft Graph mail client

**Files:**
- Create: `lib/integrations/outlook/api.ts`
- Create: `models/outlook-integration.ts`
- Create: `lib/integrations/outlook/errors.ts`
- Test: `tests/integration/outlook-graph-api.test.ts`

**Interfaces:**
- `listMessages(token, {folder, search, nextLink}) -> OutlookMessagePageDTO`
- `getMessage(token, messageId) -> OutlookMessageDTO`
- `sendMessage(token, input) -> void`
- `replyToMessage(token, messageId, input) -> void`
- `OutlookMessageDTO` contains ID, sender name/address, subject, received timestamp, preview, and full text/HTML body only for the selected message.

- [ ] **Step 1: Write failing mocked-fetch tests** for inbox/sent, search encoding, continuation pagination, detail body, validated send/reply payloads, Graph 401/403/404/429/5xx, and network errors.
- [ ] **Step 2: Run the Graph tests** and confirm the new functions/behaviors fail.
- [ ] **Step 3: Implement the Graph client** with `cache: "no-store"`, bearer tokens only on server requests, escaped Graph query parameters, and an allowlist check for `@odata.nextLink` before reusing the token.
- [ ] **Step 4: Add input schemas** for search, send, and reply; preserve message bodies from logs and browser DTOs only where needed.
- [ ] **Step 5: Run the focused Graph tests** and confirm all network calls are mocked.

### Task 4: Add tenant-scoped Outlook service and API routes

**Files:**
- Create: `services/outlook-integration.service.ts`
- Create: `app/api/integrations/outlook/route.ts`
- Create: `app/api/integrations/outlook/connect/[provider]/route.ts`
- Modify: `app/api/integrations/calendar/callback/[app]/route.ts` (reuse the registered Microsoft callback URI)
- Create: `app/api/integrations/outlook/messages/route.ts`
- Create: `app/api/integrations/outlook/messages/[messageId]/route.ts`
- Create: `app/api/integrations/outlook/messages/send/route.ts`
- Create: `app/api/integrations/outlook/messages/[messageId]/reply/route.ts`
- Create: `app/api/integrations/outlook/sync/route.ts`
- Modify: `repositories/integration-connection.repository.ts`
- Test: `tests/integration/outlook-routes.test.ts`

**Interfaces:**
- `GET /api/integrations/outlook` returns configured status and safe connection metadata.
- OAuth connect/callback supports `microsoft365` and `outlook`; callback reuses the existing Entra registration and redirects to Integrations with a closed-list result code.
- Mail routes require `resolveTenant()` and call the service with only that user's connection.
- `POST /api/integrations/outlook/sync` refreshes first inbox page and the next 30 days of calendar events through the existing Graph calendar API, updates per-capability timestamps only on success, and returns counts/timestamps.
- `DELETE /api/integrations/outlook` soft-disconnects the selected Microsoft row: clear encrypted token values, clear refresh token/expiry, retain identifiers/timestamps, and set status to `disconnected`.

- [ ] **Step 1: Write failing route/service tests** for 401 without a tenant, cross-user isolation, disconnected/missing config, refresh-and-retry once after 401, status after revoked refresh, rate-limit messaging, independent sync timestamps, and soft disconnect without row deletion.
- [ ] **Step 2: Run the focused tests** and confirm the tests fail before implementation.
- [ ] **Step 3: Implement the service** by reusing `decryptSecret`, `encryptSecret`, the existing refresh helper (updated to accept stored granted scopes), Graph calendar API, and `IntegrationConnectionRepository`.
- [ ] **Step 4: Implement the routes** with validated bodies/query strings, tenant checks, no token fields in JSON, and safe OAuth redirect result codes.
- [ ] **Step 5: Run route/service tests** with Prisma and Microsoft Graph mocked; confirm no outbound email/calendar write call is made.

### Task 5: Add mailbox UI and update Integrations

**Files:**
- Create: `components/crm/outlook-mail-section.tsx`
- Modify: `components/crm/integrations-section.tsx`
- Modify: `components/crm/section-router.tsx`
- Test: focused pure helper tests if message parsing/formatting helpers are extracted.

**Interfaces:**
- Integrations shows Outlook connection state, account email, permissions/configuration guidance, last successful sync, Sync Now, Connect/Authorize Mail, Disconnect confirmation, and Open Inbox.
- `/app/outlook` renders Inbox/Sent, search, pagination, list/detail, compose/send, reply, loading, empty, permission, disconnected, and provider error states.
- Calendar cards continue using existing calendar components/routes; their CRUD uses existing calendar DTOs and Graph event IDs.

- [ ] **Step 1: Add a CRM route case** for `outlook` and link to it from the Outlook Integrations card.
- [ ] **Step 2: Implement the mailbox using the new APIs** with responsive Tailwind styles matching light/dark conventions and disabled controls while requests are pending. Extend the existing calendar manager with Outlook event create/update/delete controls and upcoming events, reusing its Graph CRUD routes and time-zone handling.
- [ ] **Step 3: Add confirmation before disconnect and before deleting a calendar event.** Do not run those write operations in tests.
- [ ] **Step 4: Exercise unauthenticated, connected/calendar-only, full mail consent, empty inbox, pagination, Graph error, send/reply, and disconnected UI states in the local app.**

### Task 6: Apply the additive database migration safely

**Files:**
- Apply: `prisma/migrations/<timestamp>_outlook_connection_metadata/migration.sql`

**Interfaces:** None.

- [ ] **Step 1: Re-run the read-only migration status check immediately before deployment.** Require Supabase reachable, no drift, and no pre-existing pending migration. If any condition fails, do not apply any migration and report the exact condition.
- [ ] **Step 2: Apply with `npx prisma migrate deploy --schema prisma/schema.prisma` only when the Outlook migration is the sole pending migration.** Never run `migrate reset`, `db push`, destructive SQL, or seed scripts.
- [ ] **Step 3: Verify migration status and confirm the additive migration is applied.**
- [ ] **Step 4: Regenerate the Prisma client if required** and confirm the existing calendar connection rows remain present.

### Task 7: Configuration documentation and final verification

**Files:**
- Modify: `.env.example` (only if the required Microsoft names/redirect comments are missing)
- Create: `docs/outlook-integration-setup.md`
- Test: `npx tsc --noEmit`, `npm run lint`, and `npx vitest run`

**Interfaces:** None.

- [ ] **Step 1: Document Entra supported account types, delegated Graph permissions, callback URL `<APP_URL>/api/integrations/calendar/callback/microsoft`, app secret placement, required local variables, and local setup/test steps.** Existing variable names are `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_CALENDAR_REDIRECT_URI`, `APP_URL`, and `INTEGRATIONS_ENCRYPTION_KEY`.
- [ ] **Step 2: Run `npx tsc --noEmit`.** Expected: exit 0.
- [ ] **Step 3: Run `npm run lint`.** Expected: exit 0 or document pre-existing failures separately.
- [ ] **Step 4: Run `npx vitest run`.** Expected: all tests pass or existing unrelated failures are reported with test names.
- [ ] **Step 5: Review the complete diff** against the current dirty working tree and verify no unrelated user changes were reverted or overwritten.
