# Notifications System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement durable, tenant-safe CRM notifications with live Realtime delivery, browser push, SMTP email, event producers, preferences, and reminders.

**Architecture:** Prisma PostgreSQL stores notifications, push subscriptions, and channel deliveries. The authenticated API is the only history CRUD path. Supabase private Broadcast delivers low-latency events using a server-only secret, while Web Push and SMTP use persisted delivery jobs dispatched by a protected minute scheduler.

**Tech Stack:** Next.js 14 App Router, TypeScript, Prisma 5/PostgreSQL, Supabase Auth + Realtime, React, Tailwind, Vitest, `@supabase/supabase-js`, `web-push`, Nodemailer.

**Spec:** `docs/superpowers/specs/2026-11-13-notifications-system-design.md`

## Global Constraints

- Keep Prisma/PostgreSQL as CRM history storage; do not migrate CRM data to Supabase Postgres.
- Use workspace and recipient scope in every repository operation.
- Never return server-only Supabase, SMTP, or VAPID private keys to the browser.
- Do not disable RLS; deny direct Supabase data-table access and authorize Realtime private topics per `auth.uid()`.
- Reuse existing `Profile` preferences, `LeadService`, calendar CRUD, Zoom integration, and theme tokens.
- Handle deduplication and channel retries idempotently.
- Prompt for browser permission only from an explicit user click.
- Use native execution in this current checkout and preserve unrelated working-tree changes.

## Review Focus

- Foreign recipient ID or guessed notification ID → scoped query returns not found; no data leaks.
- Duplicate event/cron race → unique event key and atomic insert create one row/job.
- Supabase token missing/expired or Realtime down → in-app polling fallback, no permission bypass.
- SMTP/VAPID misconfiguration or transient delivery error → notification persists; retry is scheduled and errors are sanitized.
- Due-time boundary, timezone/DST, cancelled/completed task → reminder fires at most once for the correct due time.

---

### Task 1: Persistence, profiles, and tenant-safe APIs

**Files:** Modify `prisma/schema.prisma`, `models/profile.ts`, `services/profile.service.ts`, `repositories/profile.repository.ts`; create Prisma migration and notification model/repository/service/routes.

**Interfaces:** `NotificationService.create(input)`, `list(tenant)`, `markRead(tenant,id)`, `markAllRead(tenant)`, `delete(tenant,id)`, `updatePreferences(userId,input)`, each taking server-resolved ownership context.

- [ ] Add tests for duplicate event keys, tenant-scoped list, mark/read/delete and expanded preferences.
- [ ] Run those tests and confirm new cases fail before implementation.
- [ ] Add models, unique/index constraints, RLS/revoke statements, preference columns and Prisma migration.
- [ ] Implement validated and tenant-scoped API routes; generate Prisma Client after schema changes.
- [ ] Run targeted persistence/API tests.

### Task 2: Delivery adapters and live client

**Files:** Create `services/notification-delivery.service.ts`, Supabase Realtime client/server helpers, SMTP and Web Push adapters, push subscription routes, `public/sw.js`, VAPID utility/tests; modify package manifests and env docs.

**Interfaces:** `deliverNotification(notificationId)`, `dispatchDueDeliveries(limit)`, `broadcastNotification(notification)`, and authenticated push-subscription create/delete.

- [ ] Test private topic construction, SMTP/push delivery status, retry rules, invalid/expired push endpoints, and permission-state UI helpers.
- [ ] Add service-only broadcast, own-topic RLS SQL, browser Realtime subscriber with polling fallback, service worker and settings permission action.
- [ ] Add SMTP and Web Push configuration validation without exposing secrets.
- [ ] Run adapter, permission, and delivery tests.

### Task 3: Event producers and reminder dispatcher

**Files:** Modify lead, lead note, calendar CRUD, Zoom create flow, security routes; create Zoom update/cancel API handlers and a protected `app/api/notifications/dispatch/route.ts` with reminder/calendar reconciliation services.

**Interfaces:** Producers call `NotificationService.create` with stable `eventKey`, user recipient, safe deep link, and event type. Dispatcher is idempotent and rejects requests without `CRON_SECRET`.

- [ ] Test lead assignment, lead note, calendar/Zoom scheduled/updated/cancelled, security events, task reminder boundaries and cross-user recipient validation.
- [ ] Add producers after successful domain writes and before returning, without leaking provider errors into successful writes.
- [ ] Add dispatcher retry/reminder logic and provider calendar reconciliation with stable external event keys.
- [ ] Run targeted producer/dispatcher tests.

### Task 4: Bell and settings UI

**Files:** Modify `components/app-shell/app-topbar.tsx`, existing notification settings card/schema, and add a small client notification feed/realtime hook as needed.

**Interfaces:** Feed renders `NotificationDTO[]`, `unreadCount`, loading/error; mutations call authenticated API; browser permission action posts a PushSubscription only after click.

- [ ] Add component-level logic tests where supported by existing test setup; otherwise test pure feed/permission modules.
- [ ] Implement responsive, themed dropdown, count, icons, timestamps, read/read-all/delete, safe links, empty/loading/error states, and preference switches.
- [ ] Run focused tests, TypeScript, lint, and full one-shot Vitest suite.

### Task 5: Database and end-to-end verification

- [ ] Verify Prisma migration status and apply the additive migration to the configured development database using the existing workflow.
- [ ] Verify Supabase Realtime private-channel setup through the project API when credentials are configured; never print secrets.
- [ ] Run TypeScript, lint, and all tests; record any unavailable external-provider checks and their setup requirements.
- [ ] Inspect final diff to ensure unrelated changes remain untouched.
