# PrismConnex CRM Notifications Design

## Intent

Turn the existing notification preferences and header bell into a durable notification system. Users need a history of relevant CRM activity, an unread count, live updates, browser notifications, email delivery, and controls over which events and channels reach them.

## Existing project facts

- CRM records are stored through Prisma in PostgreSQL. Supabase currently provides Auth and Storage, not the CRM database.
- The `Profile` record already stores `notifyEmail`, `notifyPush`, `notifyNewLead`, `notifyTask`, and `notifySystem`; the update API is authenticated. The current card says delivery is not implemented.
- The header bell is an empty dropdown. No notification model, delivery queue, push subscription store, or realtime subscription exists.
- Leads and lead notes are persisted. Tasks are modeled but have no task API or scheduler. Calendar integrations support event CRUD. Zoom currently creates meetings but does not persist provider meeting IDs or expose update/cancel operations. The Teams tile is a fixed meeting URL; Microsoft calendar events are the provider-backed event path.
- The app stores Supabase access/refresh tokens in an HttpOnly cookie. Prisma uses local/CRM PostgreSQL. Supabase Realtime therefore uses private Broadcast as a transport bridge; notification history remains in Prisma.

## Goals

- Store notifications and delivery state in tenant-scoped Prisma tables, deduplicated by recipient and event key.
- Generate notifications server-side for new/assigned leads, lead notes (the existing in-app message-like activity), task reminders, calendar event lifecycle changes, Zoom meeting lifecycle changes, and account security changes.
- Deliver private live events through Supabase Realtime Broadcast and render them immediately in the header.
- Offer an unread badge, accessible dropdown, mark-one/read-all/delete actions, deep links, timestamps, loading/empty/error states, and light/dark styling.
- Use browser Push API + a service worker for delivery when the app is closed. Request browser permission only from a user-initiated Settings action.
- Deliver email through configured SMTP, with persisted delivery records and retries from the protected dispatcher.
- Extend existing profile preferences rather than create a parallel preferences store.
- Enforce private Realtime topics with a Supabase `realtime.messages` RLS policy. Keep server-only secrets out of client bundles and APIs.

## Product behavior and assumptions

- “New message” means a new `LeadNote`, because the project has no separate chat/message model or route. This does not add a chat product.
- Teams meeting events are Microsoft Graph calendar events managed through existing calendar CRUD. The existing fixed Teams join URL remains untouched.
- Zoom meeting create/update/cancel activity is managed through CRM routes. Zoom webhook configuration for activity created outside this CRM is not assumed.
- Task reminders fire once, 15 minutes before a task due time; the dispatcher is safe to invoke more often because event keys are unique.
- Browser notifications use existing `notifyPush` preference. New `notifyMeeting` and `notifyMessage` preferences extend the existing profile fields. Email uses existing `notifyEmail`.
- Realtime requires the Supabase project to allow private Realtime channels and a server-only secret API key. If the user lacks a Supabase token (local mock sign-in), the UI falls back to authenticated short polling.
- Email delivery requires SMTP host/port/user/password/from environment settings. Push requires VAPID public/private/subject settings. Neither provider is currently configured in the project.
- Provider-side edits made outside the CRM are discovered by the protected calendar sync dispatcher; no Google Pub/Sub or Microsoft webhook products are introduced.

## Architecture

1. `NotificationService` validates event recipients against workspace membership, checks their profile preferences, inserts a deduplicated history row, creates per-channel delivery jobs, and best-effort sends email/push/realtime.
2. Prisma repositories scope reads and mutations by `workspaceId` and `recipientId`. The database denies direct Supabase API access to history rows; authenticated server routes are the only CRUD path.
3. The server sends a private Supabase Realtime Broadcast on `notifications:<supabase-user-uuid>`. Browser clients subscribe only to their own private topic using the user’s short-lived Supabase access token. Realtime RLS checks that topic UUID equals `auth.uid()`.
4. Web Push subscriptions and email delivery attempts are persisted. A `CRON_SECRET`-protected dispatcher retries pending delivery and finds due reminders / provider calendar changes.
5. Settings extend the existing Profile notification schema/API/card. The browser permission request remains an explicit button action and never runs on page load.

## Data and security

- `Notification`: workspace, CRM recipient, optional actor, type, title, description, link, dedupe key, read/deleted/created timestamps; no confidential meeting join URL is included in shared notification copy.
- `NotificationDelivery`: notification, channel, status, retry count, next attempt, sanitized last error; unique notification/channel.
- `PushSubscription`: workspace and user, endpoint, encrypted `p256dh`/`auth` values, expiration and timestamps; unique endpoint.
- Existing profile preferences gain meeting and message booleans. RLS remains enabled. Supabase `anon` / `authenticated` receive no direct table permissions for app notification data. Only the existing Prisma database role writes notification history.
- Realtime private topic policy permits authenticated users to read Broadcast events only on their own topic. Client Broadcast writes are denied.
- All API list/read/delete/push subscription operations require the current session and resolve tenant context server-side.

## Non-goals

- Adding a separate chat system, SMS provider, arbitrary outbound messaging interface, or provider-account inbox sync.
- Exposing service-role/secret keys in browser JavaScript.
- Sending or storing email bodies, meeting credentials, Zoom host URLs, or attendee lists in notification payloads.
- Changing the CRM's existing login strategy or moving CRM data from Prisma PostgreSQL to Supabase Postgres.

## Manual configuration

- Add a server-only Supabase secret key as `SUPABASE_SECRET_KEY` (or the project's existing service-role key name) for private Realtime Broadcast sends. Configure private channels and apply the own-topic RLS policy in `supabase/sql/`.
- Configure SMTP environment values for email.
- Generate VAPID keys and configure VAPID environment values for Web Push.
- Schedule `POST /api/notifications/dispatch` every minute with `Authorization: Bearer <CRON_SECRET>`.
- Apply the checked-in Prisma migration using the existing PostgreSQL migration workflow and generate Prisma Client.

## Acceptance criteria

- Only authorized workspace users can read/mutate their own notification rows and subscriptions; a foreign recipient cannot be reached by id.
- A duplicate event key produces one notification and one delivery per channel.
- Notification count and row update immediately on a Realtime event; polling keeps demo-mode sessions usable.
- Read, read-all and delete are persisted and reflect in count/dropdown.
- Browser permission is requested only after a click; denied/default/granted states are visible, and a saved subscription can receive pushes when the CRM is closed.
- SMTP and push delivery failures are persisted and retried without losing in-app history.
- Lead assignment, lead note, task reminder, calendar lifecycle, Zoom lifecycle, and security event paths honor preferences and don't expose data to another user.
- Existing Teams, Zoom, calendar, profile, and auth functionality remains intact.
