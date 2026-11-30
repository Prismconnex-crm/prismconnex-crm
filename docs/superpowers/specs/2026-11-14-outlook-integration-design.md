# Microsoft Outlook integration design

## Intent

Let an authenticated PrismConnex user connect a personal Outlook.com account or a Microsoft 365 work account, use Outlook mail inside the CRM, and manage its calendar from the existing calendar integration. Outlook stays the source of truth for calendar events, as confirmed by the user. This keeps event IDs provider-owned and avoids a second event store that could create duplicates or sync conflicts.

## Current state and constraints

- The app uses Next.js App Router, TypeScript, Supabase Auth, Prisma, and PostgreSQL hosted by Supabase. `resolveTenant()` maps the signed-in Supabase user to a CRM user and workspace; integration routes use this context.
- `IntegrationConnection` already stores per-user/workspace OAuth connections, encrypted access and refresh tokens, scopes, expiry, provider, and account email. It has no Microsoft account ID or explicit last-sync timestamps. Its unique key is `(workspaceId, userId, provider)`.
- `lib/integrations/calendar/*` already implements Google and Microsoft Graph calendar OAuth with state validation, PKCE, encrypted state cookies, token exchange/refresh, error mapping, and calendar CRUD. The Microsoft provider split supports work/school (`microsoft365`) and personal (`outlook`) accounts.
- The Integrations page has a Microsoft Outlook calendar card and the Outlook logo. Outlook Mail is still a manual setup/catalog item. Microsoft Teams is a static join link; this change does not add Teams APIs.
- There is no general local CRM calendar/event table. The Meetings view is focused on Google Meet events. Calendar work should therefore use the existing Graph adapter and remote event IDs, rather than creating a local mirror.
- `.env.example` already names `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, and `INTEGRATIONS_ENCRYPTION_KEY`. The local environment has the encryption key configured, but Microsoft OAuth credentials are absent. Do not print or expose secret values. A read-only `npx prisma migrate status --schema prisma/schema.prisma` check successfully reached the configured Supabase database: all 24 checked-in migrations are applied and the schema is up to date. Repeat the check immediately before deploying the new additive migration.
- Never use a real mailbox to send a test message or delete a real event.

## Goals

- Connect Outlook from Integrations, show connection/account/sync status, offer manual sync and disconnect confirmation, and provide clear loading and error feedback.
- Add authenticated server routes and a CRM mailbox experience for inbox and sent mail, individual message reading, searching, pagination, sending, and replying, using Microsoft Graph only.
- Reuse the existing Microsoft OAuth registration, PKCE/state flow, encrypted token storage, refresh behavior, and calendar Graph adapter.
- Request calendar permissions at calendar connection time and mail permissions only when the user first opens mail features. Ask for `User.Read`, `Calendars.ReadWrite`, `Mail.Read`, `Mail.Send`, and `offline_access` as needed. Do not request `Mail.ReadWrite` because the requested email operations do not modify existing messages.
- Add the Microsoft account ID and last-sync timestamp without deleting or overwriting existing connection rows. Keep access and refresh tokens server-only and encrypted.
- Preserve existing Google calendar, Zoom, Teams link, and other integration behavior.

## Non-goals

- No Teams API or meeting creation integration.
- No Outlook calendar mirroring into a new local CRM event table, or bidirectional sync. Graph remains the calendar source of truth; existing event CRUD and event IDs are reused.
- No email deletion, marking read/unread, folders, attachments, or background sync worker.
- No test that sends a real email or deletes a real calendar event.

## Approaches considered

1. **Extend the existing Microsoft connection and OAuth service (selected).** Request mail consent only on the first mail action, then store the granted scope set and refreshed tokens on the user's existing `microsoft365` or `outlook` connection. This reuses the PKCE, state validation, encryption, and token refresh already in place and avoids competing refresh-token records.
2. **Create a separate Outlook mail connection.** This separates calendar and mail scopes, but adds a second OAuth/token lifecycle and can leave calendar and mail refresh tokens out of sync for the same Microsoft account.
3. **Replace the current calendar integration with a new unified provider implementation.** This could consolidate code but risks regressions in working Google and Microsoft calendar flows without adding value over extending the current adapter.

## Design

### Connection and authorization

- Keep `microsoft365` for work/school accounts and `outlook` for personal accounts; both use the existing Microsoft Entra app and callback path. Preserve current calendar-only connections.
- Extend the existing Microsoft OAuth helpers with capability-aware scopes. Calendar connect keeps its current permission request. Opening Mail while a connection lacks the required mail grants starts incremental consent with the existing account selected where possible; successful consent updates the same row and retains the calendar grants.
- Validate state, PKCE, callback origin/URI, session user, workspace, and provider exactly as the existing callback does. Use `User.Read`/Graph `/me` to verify identity and obtain the Microsoft account ID and email.
- If the verified Microsoft account ID differs from the account already stored for this provider, reject the callback without changing the row. The user must explicitly disconnect the current account before connecting a different one.
- Refresh using the stored granted scopes, persist rotated encrypted tokens and expiry, and mark a connection expired when refresh is revoked. Never return tokens to the browser.
- Disconnect requires a confirmation in the UI, clears encrypted access/refresh tokens, and marks only the current user's selected Microsoft connection `disconnected`. Preserve the row and its identifiers/timestamps; do not affect Google or another user's row or send/delete mail/calendar data.

### Database

- Add nullable `accountId`, `lastMailSyncAt`, and `lastCalendarSyncAt` fields to `IntegrationConnection`; keep existing keys and rows intact. Add a forward-only Prisma migration. No separate integration table or event mirror is needed.
- “Sync Now” fetches the first inbox page and the upcoming calendar window live from Graph. Update each capability's timestamp only when its fetch succeeds; show the newest timestamp on the connection card and individual timestamps in the mailbox/calendar views. The API response returns status, account email, provider/account ID as appropriate, scopes/capabilities, and sync timestamps only; never token material.
- Keep all repository reads/writes scoped to the resolved workspace and CRM user. Preserve Supabase Data API restrictions/RLS for the integration table.

### Mail experience and API

- Turn the Outlook Mail catalog item into a real connection state/card in Integrations, sharing account status with the Microsoft calendar card. Show Connect/Authorize Mail, Sync Now, Disconnect, account email, and last-sync time as applicable. Add an authenticated Open Inbox action after mail permission is granted.
- Add a mailbox surface in the existing CRM route structure, linked from Integrations. Include Inbox and Sent views, search, paginated results using Graph `@odata.nextLink`, sender/subject/date/snippet, and an individual message view. Show loading, empty, disconnected, authorization-needed, rate-limit, and network/provider error states.
- Add Graph-backed server endpoints for status/consent, mail listing/search, single-message read, send, reply, and explicit sync. Validate request bodies, recipient addresses, pagination, and Graph continuation URLs. Reply uses Graph's reply/send operation; no existing-message mutation permission is needed.
- All routes resolve the tenant and load/refresh the user's encrypted token server-side. Handle 401 once by refreshing and retrying; map 403 to consent/permission guidance; respect 429 `Retry-After`; avoid logging message bodies, tokens, or secrets.

### Calendar experience and API

- Reuse existing `/api/integrations/calendar/[provider]` routes and Graph API adapter for list/read/create/update/delete; retain Graph UTC conversion and all-day event handling.
- Surface Outlook's upcoming events and supported event CRUD from the existing calendar integration UI. Use the Outlook event ID/calendar ID for updates and deletes. No local mirror means the Graph event list itself prevents duplicates.
- Add explicit calendar sync/status updates to `lastCalendarSyncAt`; distinguish mail and calendar permission status so mail consent is not implied by a calendar-only connection.
- Require a user confirmation before deleting an event. Tests use mocked Graph responses only.

### Configuration and operations

- Add any new environment variable names to `.env.example` only if required; reuse `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_CALENDAR_REDIRECT_URI`, `APP_URL`, and `INTEGRATIONS_ENCRYPTION_KEY`.
- Document an Entra app registration supporting organizational and personal Microsoft accounts, delegated Graph permissions, the redirect URI `<APP_URL>/api/integrations/calendar/callback/microsoft`, and a client secret configured only server-side. Keep `Mail.Read`/`Mail.Send` consent incremental; never add `Mail.ReadWrite`.
- Provide migration and local setup instructions. The current checked-in environment example already includes the core Microsoft variables, so avoid adding duplicate names.

## Verification

- Add focused unit/integration coverage for scope merging, state/session binding, token encryption and refresh, provider error handling, tenant isolation, Graph pagination/search, send/reply request validation, calendar time conversion, and safe mocked CRUD.
- Run TypeScript checking, lint, and the available test suite after implementation, as requested. Do not make live Graph write calls during verification.
- Verify the Integrations page and mailbox states in light/dark and responsive layouts through the existing local app.

## Implementation calls left to the builder

- Keep existing Microsoft calendar connect behavior and ask for mail scopes only when the user opens the mailbox.
- Put the mailbox in the existing CRM app route tree and link it from Integrations, rather than expanding the already large Integrations page into a full mail client.
- Treat Graph as the only calendar event store; separate mail/calendar timestamps record successful fetches, not a separate event mirror.
