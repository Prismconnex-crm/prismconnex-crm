# Notification delivery setup

Notification history is stored in the CRM Prisma database. The bell API is scoped to the authenticated user's active workspace and recipient id. Supabase Realtime is only the live transport; it does not store notification data.

## Database

Apply the additive Prisma migration with the normal deployment migration command:

```sh
npx prisma migrate deploy
```

The migration adds `Notification`, `NotificationDelivery`, and `PushSubscription`, plus the meeting and message preference columns on `profiles`. The three notification tables enable PostgreSQL RLS and revoke access from Supabase `anon` and `authenticated`; the app accesses them through its server-side Prisma connection.

## Supabase Realtime

Run [`supabase/sql/007_notification_realtime.sql`](../supabase/sql/007_notification_realtime.sql) in the Supabase SQL editor. In Supabase Realtime settings, turn off public access. The policy allows an authenticated session to read only its own `notifications:<auth uid>` private topic. Browser clients cannot publish notification events.

Set server-only `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) to enable private Broadcast. The server uses it only in the Realtime REST request. The browser receives the Supabase URL, anon key, and its short-lived user access token from an authenticated endpoint. Without the server key, the bell remains usable through its 30-second polling fallback.

## Email and browser push

Email requires `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and `NOTIFICATION_FROM`. The queue creates email deliveries only when SMTP is configured and the user's email preference is enabled.

Web Push requires `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (for example `mailto:admin@your-domain`). Generate a VAPID pair with the installed `web-push` package's `web-push generate-vapid-keys` command. Set `INTEGRATIONS_ENCRYPTION_KEY` as well; subscription keys are encrypted at rest using the existing AES-256-GCM helper. Serve the app over HTTPS in production. Permission is requested only from the Settings button; denied permission must be changed in browser settings.

## Scheduled work

Set a long random `CRON_SECRET` and call `POST /api/notifications/dispatch` every minute with `Authorization: Bearer <CRON_SECRET>`. Configure this in the deployment platform's scheduler. It creates due task reminders, sends pending email/push deliveries, and retries transient failures with backoff. If the route is not scheduled, in-app/realtime events still work, but task reminders and outbound delivery queues will wait.

## Scope notes

The current CRM has no separate chat/message entity, so “new message” notifications are generated from new lead notes. Microsoft calendar events are created, updated, and cancelled through the existing Google/Microsoft calendar integration routes; the reminder dispatcher checks connected calendars every minute. The current Teams tile opens a fixed meeting link; it does not create Teams meetings. Zoom currently exposes meeting creation only; its notification is emitted on creation. Updating or cancelling Zoom meetings requires the CRM to store Zoom meeting ids and expose corresponding update/delete actions. External edits made directly in Google/Microsoft/Zoom are not received through provider webhooks.

Gmail, Outlook Mail, and Microsoft 365 support connected inboxes. With the Messages notification preference enabled, the top bar checks connected inboxes every 30 seconds while the CRM tab is visible and when it regains focus. The first successful check establishes a silent baseline. Later checks show the latest new arrival below the bell with the sender and subject, for 10 seconds or until dismissed. Clicking opens the corresponding mailbox. These are transient in-app popups, not stored bell-history entries or background desktop notifications; there is no new email/push delivery or mail-body storage. Provider failures retain the previous baseline and do not block the other inboxes. LinkedIn remains a profile link, without incoming-post notifications. Outbound notification email via SMTP is a separate channel.
