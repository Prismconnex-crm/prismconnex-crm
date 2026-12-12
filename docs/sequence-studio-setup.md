# Sequence Studio setup

## Current implementation
The Studio saves workspace drafts, selects CRM leads/contacts, previews personalized plain-text emails, sends an explicit test to the signed-in user's email, and launches email/wait sequences through that owner's Gmail, Outlook or Microsoft 365 connection. Workspace members can read sequences; only their sales/admin owner can edit or send them. Launched content and sender are immutable; duplicate to change them.

Every recipient email is normalized and deduplicated within a sequence. A recipient can be stopped individually or suppressed across workspace sequences. Suppression blocks future enrollment as well. The first version uses reply-to-stop text, not public unsubscribe links. Incoming mail from that exact address after enrollment conservatively stops further steps, even if unrelated to the sequence. Checks run before sends, including archived mail; this is not an instant inbox webhook. Bounce classification, open tracking, HTML campaigns, threaded follow-ups, and task steps are not implemented.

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

**What runs on every send** (`services/sequence-graph-runner.ts`): mailbox still connected and unchanged (else the whole sequence pauses with a reason and the recipient waits — nothing sent); suppression list; stop rules (meeting booked from the connected calendar, Gmail hard bounce → stop/suppress, reply / out-of-office per policy); send window, shared daily limit, minimum gap. Provider auth errors pause the sequence; `rate_limited` backs off 1/5/30 min; any other provider error is *uncertain* → review, never resent.

**Signals are never guessed**: bounces are read only from Gmail (Outlook → unknown, never "bounced"); delivery rate is not shown (providers confirm acceptance only); positive-reply sentiment and link clicks are not tracked.

**Event sequences**: `config.event {slug, name, date}`; event-relative waits (`{mode:'event', offsetDays, hour}`) are resolved at run time in the sequence timezone, so changing the date moves every waiting recipient. A point already passed continues at once.

**Automation**: triggers `sequence.replied`, `sequence.meeting_booked`, `sequence.completed` (optionally scoped to one sequence), emitted for lead recipients with an occurrence key per enrollment (no duplicates; loop guard applies). Existing actions enroll/remove leads.

**Local verification**: `npm run dev`, `npm run cron:dispatch`, open /app/sequences. Use "Send test to myself" (goes only to your sign-in address) and the Preview dialog (email per person, A/B, missing variables; path simulation with assumed outcomes). Tests: `npx vitest run tests/integration/sequence-studio-v2.test.ts tests/integration/sequence-graph-runner.test.ts` — providers and DB are mocked.
