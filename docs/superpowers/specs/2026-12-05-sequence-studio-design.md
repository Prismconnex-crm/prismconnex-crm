# Sequence Studio first version

The user approved continuing the recommended email follow-up workflow on 2026-12-05. Build it in the existing app, preserving unrelated mail and notification changes.

## Approach
Use PostgreSQL-backed drafts and a protected cron dispatcher with the existing Gmail/Outlook services. Browser timers cannot deliver when the app is closed. An external automation service would add a new dependency and duplicate the existing integrations. No dependency installation or production migration is authorized by this task.

## Workflow
Workspace members can view sequences. Sales reps/admins create and manage their own sequences using their own connected mailbox. Drafts contain a name, connected sender, up to ten plain-text email steps with a wait in days before each step, CRM lead/contact recipients, timezone, weekday sending window and daily cap. Preview substitutes firstName/companyName/eventName and blocks unresolved fields. Test mail is sent only by an explicit user action, to the signed-in user's email. Launch requires a configured dispatcher, valid read/send scopes, and validated recipients. Active and paused sequences have immutable content; duplicate to edit. Pause prevents new sends; already in-flight mail may finish. Recipients can be stopped individually.

## Persistence and sending
Extend the existing Sequence model with JSON configuration; add recipients and delivery-attempt records without changing existing enrollments. Store recipient snapshots from tenant-scoped CRM records; never accept arbitrary recipient details from the browser. Atomic claims and unique recipient/step keys prevent concurrent duplicate sends. Before follow-ups, query the mailbox for incoming mail from that recipient after enrollment; conservatively stop on any response, including opt-out requests. Fail closed if reply checking fails. Explicit rejection/rate limiting can be retried; ambiguous send failures and stale processing require review rather than automatic resend. Delivery labels mean provider acceptance, not confirmed delivery. Keep access tokens in the existing integration store only.

## UI
Sequence list plus Overview, Steps, Recipients, Activity, Settings tabs. Draft save, preview, send-test, launch, pause/resume, duplicate, and stop-recipient actions have visible busy/error states. Preserve the previous email designer source; use the new functional workflow as the default page.

## Boundaries
First release supports plain-text email/wait steps, recipient activity and stop-on-response. No open tracking, AI generation, automatic lead conversion, manual task steps or automatic bounce classification. A reply asking to unsubscribe stops that enrollment; users can also suppress an email across workspace sequences. Public unsubscribe links are deferred, so every email includes a reply-to-stop instruction. User must configure the cron endpoint; deployment docs must clearly report this and migration requirements. No live outreach is sent during verification.

## Verification
Node tests cover validation, scheduling/DST, personalisation, tenant/owner boundaries, duplicates, pause/stop, reply-check failure, stale claims, and ambiguous send handling. Run focused lint/types/tests using existing dependencies. Do not run a production build or generate clients under AGENTS.md without a separate request. Migration remains pending for a hosted database until approved.
