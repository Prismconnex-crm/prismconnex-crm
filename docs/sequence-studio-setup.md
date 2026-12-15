# Sequence Studio setup

## Current implementation
The Studio saves workspace drafts, selects CRM leads/contacts, previews personalized plain-text emails, sends an explicit test to the signed-in user's email, and launches email/wait sequences through that owner's Gmail, Outlook or Microsoft 365 connection. Workspace members can read sequences; only their sales/admin owner can edit or send them. Launched content and sender are immutable; duplicate to change them.

*(First version, kept for history; the graph engine and v2 below supersede the limits listed here. People-facing guide: [sequence-studio-user-guide.md](sequence-studio-user-guide.md).)* Every recipient email is normalized and deduplicated within a sequence. A recipient can be stopped individually or suppressed across workspace sequences. Suppression blocks future enrollment as well. The first version uses reply-to-stop text, not public unsubscribe links. Incoming mail from that exact address after enrollment conservatively stops further steps, even if unrelated to the sequence. Checks run before sends, including archived mail; this is not an instant inbox webhook. Bounce classification, open tracking, HTML campaigns, threaded follow-ups, and task steps are not implemented.

## Database activation — administrator approval required for production
The new migration is `prisma/migrations/20261205120000_sequence_studio/migration.sql`. It adds nullable `Sequence.config` and three new tables: `SequenceRecipient`, `SequenceAttempt`, `SequenceSuppression`. Existing steps, enrollments and email records remain unchanged. No migration has been applied by this implementation.

1. Confirm the target database/environment and obtain approval before a production migration.
2. Inspect `prisma migrate status` and review all pending migrations, not just this one. Back up the database according to the deployment process.
3. Once authorized, deploy the reviewed migrations with `npx prisma migrate deploy` in the target environment. Do not use `db push` or reset.
4. Regenerate Prisma during the authorized deployment/build process. Runtime access to the new fields uses parameterized SQL so existing generated clients do not block the local code update.
5. Restart the app and verify draft save/reload before enabling sending.

## Dispatcher
Use a secret in server environment configuration, never in source or client-side variables. Reuse `CRON_SECRET` if the notification scheduler already has it; do not rotate a working secret casually. Set `SEQUENCES_ENABLED=true` only when the scheduler is installed. Default is false.

Schedule an authenticated **POST** to `/api/sequences/dispatch` every minute with `Authorization: Bearer <CRON_SECRET>`. The endpoint is not a browser GET. Each invocation keeps claiming due recipients for up to about 50 seconds (at most 200 per call), so throughput is bounded by provider latency, each sequence's daily limit and its sending window, not by the schedule. Hosting must allow up to 120 seconds, because a send that started before the budget ran out may still be finishing. Overlapping workers reserve atomically. The configured limit is a rolling 24-hour sender counter across sequences owned by the same user/provider; each sequence's limit determines whether its next reservation is allowed. Sending windows use the sequence timezone. A wait day is an elapsed 24 hours, then adjusted to the next allowed local sending window.

The enable flag reports configuration, not scheduler health. Monitor the scheduler for successful POST responses and the Activity tab for progress. Without cron, drafts work but launched sequences cannot progress. Local scheduling also needs the development server and computer to remain running.

## Failures and recovery
Mailbox disconnects, missing grants or revoked workspace access prevent sending. Gmail temporary read/rate errors can recover on subsequent checks. Pre-send verification failures and explicit rate-limit rejections are deferred 15 minutes, with at most three claims per recipient/step. Unknown send results are **not automatically retried**: they require checking the Sent folder, because sending may already have succeeded. A worker interrupted for five minutes also moves the recipient to review. Stop that recipient after investigating; if appropriate, create a new sequence for remaining follow-up rather than replaying an uncertain send.

Pause/stop prevents new provider calls after the final sending check; already in-flight calls may finish. `accepted` means provider acceptance, not inbox delivery. Activity keeps the current attempt status for each recipient/step, including retry count in storage. Reply notifications use the existing Messages preference and do not block stopping if notifications fail.

## Verification boundaries
No real mail should be sent by automated tests. Unit/service/route tests mock provider and database boundaries. SQL lifecycle can additionally be checked in a disposable development database. The live remote database and production scheduler need separate authorized deployment verification; passing unit tests is not evidence of provider delivery or production migration success.

Provider references: [Gmail message filtering](https://developers.google.com/workspace/gmail/api/guides/filtering), [Microsoft message filters](https://learn.microsoft.com/en-us/graph/filter-query-parameter), [Microsoft sendMail acceptance semantics](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).

## Conditional sequences (graph mode)

"New sequence" offers a **conditional** sequence (recommended template or blank canvas) or the original **simple email list**. Simple sequences keep running on the original dispatcher unchanged; "Make conditional" on a simple draft creates a separate conditional copy and leaves the original alone.

A conditional sequence is a graph stored in `Sequence.config` with `mode: "graph"`: one **Enrolled** start step, then emails, waits, if/else branches and tasks. Steps:

- **Send email**: from the owner's connected Gmail, Outlook Mail or Microsoft 365 mailbox (the existing integration; no new OAuth app). `{{Variable}}` personalisation with per-step fallbacks; a missing value without a fallback fails the step instead of sending "Hi ,". An opt-out footer is added.
- **Phone call / LinkedIn / Internal task**: creates a CRM task for the owner or a chosen member. With "wait until done or overdue" the recipient pauses until the task is completed, deleted or past due; an If / else on **Last task** then branches. LinkedIn steps are manual tasks: nothing is sent to LinkedIn.
- **If / else**: **Replied** (the owner's mailbox is checked for mail from the person since enrollment), **Last task**, and lead status, score, source, owner, job title, company, country, days since update, has email.
- **Wait** and **End sequence**. "Clicked a link" is shown disabled: click tracking is not built (the condition field and palette slot are reserved for it).

**Lifecycle.** Drafts save with an optimistic revision. **Activate** validates the graph, pins the sender mailbox, publishes version 1 and enrolls the recipients chosen on the Recipients tab. **Publish changes** publishes the next version; people already in the sequence keep the version they started on. Pause, resume, duplicate and restore-a-version into the draft are available; delete stops everyone and keeps history.

**Stopping.** Defaults: stop on reply, stop when the lead becomes CONVERTED or LOST, suppressed addresses stop, skip people already in another active sequence. Re-enrollment is off by default or allowed after N days; repliers are never re-enrolled. Automations can enroll leads into, or remove them from, an active conditional sequence ("Enroll in sequence" / "Remove from sequence" actions).

**Delivery safety.** Each step runs at most once per enrollment (the step log row is the claim). Rate-limited sends retry after 1, 5 and 30 minutes, then go to review; a send whose outcome is unclear is marked uncertain, goes to review and is never retried automatically. In review, a recipient can be retried (not for uncertain sends), skipped past the step, or stopped. The daily limit is shared between simple and conditional sequences per mailbox.

**Database.** Migration `20261211230000_conditional_sequences` (additive: new columns on `SequenceRecipient`, new tables `SequenceVersion` and `SequenceStepLog`, RLS on). Until it is applied the conditional builder answers "setup required" and simple sequences are unaffected.

**Scheduler.** No new job: `POST /api/sequences/dispatch` (every minute, `CRON_SECRET`) alternates simple and conditional recipients. Routes: `/api/sequences/graph` (create), `/api/sequences/graph/[id]` (get/save/delete), `/actions`, `/recipients` (enroll, retry/skip/stop), `/history?recipientId=`.

## Sequence Studio v2 (dashboard, templates, AI, events, analytics)

Spec: the 2026-12-12 upgrade request. It builds on the graph engine above; only one new table and one index are added.

**Database** — migration `20261212120000_sequence_studio_v2` (additive): `SequenceSchedulerHeartbeat` (scheduler health; RLS on, anon/authenticated revoked) and index `SequenceRecipient_sequence_updated_idx`. Everything else lives in existing JSON/text columns: sequence status `archived` (+ `config.archivedFrom`), recipient status `paused`, `config.pauseReason`, the new settings and step types. Apply only after `npx prisma migrate status` review and owner approval: `npx prisma migrate deploy`. Until it is applied the dashboard shows scheduler health as "unknown"; everything else works.

**Environment**
- `SEQUENCES_ENABLED="true"` + `CRON_SECRET` + the every-minute scheduler (unchanged).
- `APP_URL` + `SEQUENCE_UNSUBSCRIBE_SECRET` (32+ chars) — signed one-click unsubscribe links and `List-Unsubscribe` headers (Gmail). Without them emails carry a "reply to stop" line.
- `ANTHROPIC_API_KEY` (optional `SEQUENCES_AI_MODEL`, default `claude-opus-5-5`) — "Generate with AI" drafts. Hidden/disabled when unset. Only the user's brief is sent, never recipient data.
- No new OAuth scopes: reply, out-of-office and bounce checks use the existing Gmail read / Outlook Mail.Read scopes; sending uses the existing send scopes.

**What runs on every send** (`services/sequence-graph-runner.ts`): mailbox still connected and unchanged (else the whole sequence pauses with a reason and the recipient waits — nothing sent); suppression list; stop rules (meeting booked from the connected calendar, hard bounce (Gmail mailer-daemon notice or Outlook non-delivery report) → stop/suppress, reply / out-of-office per policy); send window, shared daily limit, minimum gap. Provider auth errors pause the sequence; `rate_limited` backs off 1/5/30 min; any other provider error is *uncertain* → review, never resent.

**Signals are never guessed**: bounces are only those whose non-delivery report reached the sending mailbox (Gmail: mailer-daemon/postmaster notice naming the address; Outlook: an NDR subject such as "Undeliverable:" found by Graph search for the address, received after enrollment, not sent by the person — a bounce the provider never reports back is not counted); delivery rate is not shown (providers confirm acceptance only); positive-reply sentiment and link clicks are not tracked.

**Event sequences**: `config.event {slug, name, date}`; event-relative waits (`{mode:'event', offsetDays, hour}`) are resolved at run time in the sequence timezone, so changing the date moves every waiting recipient. A point already passed continues at once.

**Automation**: triggers `sequence.replied`, `sequence.meeting_booked`, `sequence.completed` (optionally scoped to one sequence), emitted for lead recipients with an occurrence key per enrollment (no duplicates; loop guard applies). Existing actions enroll/remove leads.

**Local verification**: `npm run dev`, `npm run cron:dispatch`, open /app/sequences. Use "Send test to myself" (goes only to your sign-in address) and the Preview dialog (email per person, A/B, missing variables; path simulation with assumed outcomes). Tests: `npx vitest run tests/integration/sequence-studio-v2.test.ts tests/integration/sequence-graph-runner.test.ts` — providers and DB are mocked.

### Production-readiness notes (2026-12-12 audit)

- **One-click unsubscribe headers**: Gmail sends `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) when unsubscribe is configured; the POST endpoint suppresses without further interaction. Microsoft Graph only accepts custom headers that start with `x-`, so Outlook/Microsoft 365 emails carry the in-body link only.
- **Endpoint limits** (`lib/sequences/rate-limit.ts`, per user, per server process): AI drafts 10/hour, test emails 5/10 min → HTTP 429 with a wait time.
- **Template prompts**: activation refuses bracketed writing prompts left in an email (e.g. `[your value in one line]`), so template or AI placeholder text is never mailed.
- **Tests never touch the shared database**: `tests/setup.ts` points `DATABASE_URL`/`DIRECT_URL` at a closed local port unless `TEST_ALLOW_REAL_DB=1` (or the opt-in calendar DB test flag) is set.
- **Migration divergence**: the shared DB has six migrations from other branches that are not in this branch (`20260819120000_add_user_sessions_valid_from`, `20261205090000_contact_email_reveals`, `20261210120000_contact_lists`, `20261210150000_exhibitor_contact_discovery`, `20261211100000_add_exhibitor_firmographics`, `20261211180000_add_exhibitor_employee_count`). All their columns are nullable, so this branch's inserts are unaffected. Reconcile by merging the branches that own them (copy the migration folders byte-for-byte so checksums match); never edit `_prisma_migrations` or run `migrate dev/reset` against the shared DB.

### 2026-12-14 audit changes

- **Late replies are recorded** (`SequenceGraphRunner.watchOne`, `SequenceGraphRepository.claimReplyWatch`): replies are otherwise read only before the next step, so a reply to the final email was never seen. After due work, each dispatch tick checks up to 25 recipients who *completed* in the last 14 days (at least 1 h ago), each at most every 12 h. The claim moves `nextAt` forward, so concurrent workers never double-check. A human reply (not an out-of-office) moves the recipient `completed → replied`, notifies the owner (if enabled) and emits `sequence.replied` once. It is read-only and never sends. No schema change: it uses `status`, `nextAt`, `endedAt` and `context`, served by `SequenceRecipient_status_nextAt_idx`.
- **Outlook / Microsoft 365 bounces** (`lib/integrations/outlook/api.ts` `bouncedSince`): Graph cannot combine `$search` with `$filter` on messages, so it searches the address and keeps a hit only if it has an NDR subject (`Undeliverable:` and common localised or remote-MTA variants), was received after enrollment, and was not sent by the person. Graph search is eventually consistent, so a fresh NDR may take minutes to be found. A failed check sends nothing and retries.
- **Graph throttling as 403** (`ErrorExceededMessageLimit`, `MailboxConcurrency`, …) now maps to `rate_limited` (1/5/30-min backoff) instead of `permission_denied`, which used to pause the whole sequence with a misleading "reconnect your mailbox".
- **Preview and test send use unsaved edits**: the builder sends its current graph (validated with `SequenceGraphSchema`) when it is dirty; the saved draft is used otherwise.
- **Event date set for the first time** on a live sequence now wakes event waiters immediately (previously only a *changed* date did; a first date waited up to 24 h).
- **`npm run cron:dispatch` runs sequences and automations by default**, because sequence outcomes only queue Automation runs (`--sequences-only` / `--automations-only` to narrow).
- **Dashboard onboarding and troubleshooting**: `components/sequences/sequence-getting-started.tsx`, with logic in `lib/sequences/onboarding.ts`. Steps are ticked only from real overview data; steps it cannot verify are shown as tips.
- **Browser-tested fixes (same day, against the running app)**:
  - The builder's back button now asks before discarding unsaved edits ("Leave without saving?"); it used to drop them silently. The sidebar links still navigate without asking.
  - Opening an existing classic sequence shows "Loading sequence…" instead of a blank "Unsaved draft" form while it loads.
  - The dashboard and analytics tables are `relative` scroll containers, so the `sr-only` "Actions" header can no longer stretch the page sideways on phones.
  - The scheduler banner wraps "Last run" under the message on narrow screens.
  - The inner `<main>` landmarks in `sequence-section.tsx` are now `<div>`s (one `main` per page).
  - Analytics no longer says bounces are Gmail-only.
  - Unsaved edits in either editor are also guarded against in-app link navigation (sidebar, header) via `components/sequences/use-unsaved-changes-guard.ts`, not only page reloads.
  - Path preview shows a wait as "Wait · 3 days" / "Wait · until <local time>" instead of a badge plus the raw engine message.
  - `tests/integration/sequence-lifecycle.test.ts` drives the real runner through send → 5-minute wait → reply (stop + `sequence.replied`) or no reply (follow-up + completed), a crash after a send (→ review, never resent) and two simultaneous ticks (one send), against an in-memory repository that mirrors the SQL claim rules.

### Getting started and help center (2026-12-14)
- `GET /api/sequences/onboarding` returns the eight steps (`done | pending | blocked` with reasons and actions) and the help center, computed from live data by `lib/sequences/onboarding.ts`. Read-only.
- `POST /api/sequences/onboarding` `{action:'select'|'activity_reviewed', sequenceId}` — owner only; `activity_reviewed` is refused until an email/task step has really run.
- Evidence lives in `Sequence.config.onboarding` and is written only by the server: `settingsReviewed` (on a save with `confirmSettings: true`, refused unless `settingsProblems` is empty; a fingerprint makes a later settings change ask for a new review), `testAccepted` (after the provider accepted the test email), `activityReviewedAt`, `selectedAt`. The merge does not bump `revision`/`updatedAt`. Duplicates start without it. No migration.
- Draft activation now always shows a confirmation that names the mailbox, recipient count and sending window.
