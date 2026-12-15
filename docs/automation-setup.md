# Automation setup and use

Automation is a visual **trigger → condition → action** workflow engine at `/app/automation` (sidebar → Automation). Rules are drawn on a React Flow canvas, versioned, and executed **on the server** by the protected scheduler. Nothing depends on a browser staying open.

Design: `docs/superpowers/specs/2026-12-11-automation-builder-design.md`. Plan: `docs/superpowers/plans/2026-12-11-automation-builder.md`.

## 1. Apply the database migration (needs administrator approval)

The engine needs migration `prisma/migrations/20261211200000_automation_engine/migration.sql`. It replaces the v1 `20261208120000_automation_rules`, whose tables were created on the shared database without a Prisma history entry. It first renames those v1 tables to `AutomationRuleV1` and `AutomationRunV1` (their rows and indexes are kept; nothing is dropped), then is **additive only**:

- new tables `AutomationRule`, `AutomationRuleVersion`, `AutomationExecution`, `AutomationExecutionLog` and `ScheduledJob`, with RLS enabled and anon/authenticated access revoked;
- two nullable columns on `"Task"` (`leadId`, `source`) and one index.

It changes or deletes no existing rows.

The database is a shared Supabase instance whose migration history has diverged: other branches applied migrations that have no local file. **Do not run a blind `migrate deploy`.**

1. Run `npx prisma migrate status`. Confirm that `20261211200000_automation_engine` is the only migration it lists as not applied. If it lists any other local migration, review that migration first.
2. Once the owner has approved, run `npx prisma migrate deploy` (it uses `DIRECT_URL`, port 5432). Never use `db push`, `migrate dev` or `migrate reset`.
3. Run `npx prisma migrate status` again to confirm.
4. Stop the dev server, run `npx prisma generate`, then start the server again. Generation fails with `EPERM` while `next dev` holds the engine DLL. The automation code uses raw SQL, so it works without regenerating, but other code benefits from fresh types.

Before the migration is applied, the Automation page shows a "database update" message, and lead saves plus the default lead notifications keep working.

## 2. Run the scheduler

Executions, delays, retries, schedule triggers and follow-up scans all run when `POST /api/automations/dispatch` is called with `Authorization: Bearer $CRON_SECRET`. Each tick runs for about 50 s and handles at most 200 executions.

- **Locally:** keep `npm run dev` running, then in a second terminal run `npm run cron:dispatch` (Automation and Sequence Studio together; `-- --automations-only` for Automation alone). `--once` runs a single tick. The script reads `CRON_SECRET` and `DISPATCH_BASE_URL` (default `http://localhost:3000`) from `.env`.
- **Hosted:** schedule the same authenticated POST every minute, for example with Vercel Cron, Supabase `pg_cron` plus `pg_net`, or GitHub Actions. The route allows 120 s. Keep the secret server-side only.

Activating a rule does not start a scheduler. Until something calls the dispatch route, executions stay `pending`.

## 3. Using the builder

| Tab | What it shows |
|-----|---------------|
| Overview | Real counts from `AutomationExecution` (active rules, succeeded, failed, waiting, awaiting approval, success rate), plus a searchable, filterable rules table with last success and next run |
| Builder | Palette (drag, or press +), canvas (zoom, pan, mini-map, Backspace/Delete removes the selection), step inspector, validation drawer, toolbar (Save draft, Test run, Activate / Publish changes, Pause / Resume, Duplicate, Versions, Delete) |
| Templates | New Lead Alert, Lead Scoring, Automatic Lead Assignment, Inactive Lead Re-engagement and Deal Creation. Event Outreach, Meeting Follow-up, Prospect Reply Notification and Post-event Follow-up are marked "later update" |
| Executions | Filter by rule and status, open the step log, approve or reject waiting steps, retry failed runs |

**Who can do what.** Only workspace **ADMIN**s create, edit, activate, approve and retry. Every other member gets a read-only view.

**Triggers:**
- new lead
- lead assigned
- lead status changed (optional from/to)
- lead score changed (optional threshold crossed upward)
- follow-up due
- deal created
- scheduled (daily or weekly at HH:MM in a timezone; each run checks up to 500 leads, least recently updated first)

Every trigger can carry an entry filter.

**Logic:**
- **If / else:** AND/OR rule groups on status, score, source, owner, job title, company, country, days since update, and has email. Country is empty until the Event Graph slice fills it.
- **Wait:** minutes, hours or days.

**Actions:**
- in-app notification
- internal email
- email the lead (through the **rule publisher's** connected Gmail, Outlook or Microsoft 365 account; no new OAuth connection is created)
- create task (linked to the lead)
- assign lead (a fixed member, or round-robin over SALES_REP and ADMIN members)
- change status
- update fields
- calculate score (base + matching rules, kept between 0 and 100)
- create deal (converts the lead)
- call one of the workspace's signed webhooks
- stop

Triggers and actions for sequences, replies, opens and clicks, meetings and events appear disabled in the palette until those slices ship.

**Personalisation.** Use `{{FirstName}} {{LastName}} {{FullName}} {{CompanyName}} {{JobTitle}} {{Industry}} {{EventName}} {{EventDate}} {{Location}} {{SalesRepName}}`, with per-step fallback values. If a variable has no value and no fallback, the step fails with an explanation. It never sends "Hi ,".

**Approvals.** "Email the lead", "Call webhook", "Create deal" and "Assign lead" have a *Require approval* toggle. It is on by default for email and webhook. A run that reaches a gated step waits as `awaiting_approval`, the publisher receives an in-app notification, and an admin approves or rejects the step in Executions.

**Versions.** Saving changes only the draft. **Activate / Publish changes** validates the workflow, snapshots it as the next version and makes that version live. Running and waiting executions keep the version they started with. Versions → Restore copies an old version back into the draft.

**Test run.** This simulates the saved draft against a real lead you pick. Every action reports "Would …", waits are skipped, and nothing is written or sent.

**Re-enrollment** (Settings): once per lead ever, again after N days, or every time the trigger fires.

## 4. Reliability guarantees

- **One execution per rule per event.** A unique key `(workspaceId, ruleId, eventKey)` enforces this.
- **Claims.** Executions are claimed with `FOR UPDATE SKIP LOCKED` and a 5-minute lease, so overlapping workers are safe.
- **Steps run at most once.** Each action first claims its `AutomationExecutionLog` row. A step that succeeded is never repeated. If a worker crashes mid-step, that step is not re-run.
- **Retries.** Failures marked retryable back off 1, 5 and then 30 minutes, with at most 3 attempts. Validation problems, a deleted lead, a disconnected mailbox or a missing endpoint fail immediately with a clear message.
- **Uncertain sends.** If the provider failed after the send was attempted, the step is logged as `uncertain`. It is never resent, even on a manual retry: check the sender's Sent folder.
- **Loop prevention.** Changes made by automations carry a causal chain. A rule never re-enters for the same lead within its own chain, and chains stop at depth 3.
- **Pause and delete.** Pausing holds queued runs and cancels future schedule occurrences; resuming books the next one. Deleting soft-deletes the rule, cancels its open runs and keeps their history.
- **Default lead alerts.** An *active or paused* rule on `lead.created` or `lead.assigned` replaces the default lead notification. With no such rule, the default alert still fires, using the same event keys as before.

## 5. Manual test checklist

1. Apply the migration (section 1), then sign in as an ADMIN and open `http://localhost:3000/app/automation`.
2. Templates → **New Lead Alert** → Customize → **Activate**. The status shows `active v1`.
3. Start the scheduler (section 2). Create a lead in Leads. Within a minute, Executions shows a `succeeded` run, its log shows "Notification sent", and the bell shows the alert.
4. Builder: drag a **Wait** between two steps. Connecting an action to two next steps, or creating a loop, is refused with a message. Problems are listed in the validation drawer and clicking one selects the step.
5. Templates → **Inactive Lead Re-engagement**. Its email step needs approval. Activate it, then use **Test run** on a lead: every step says "Would …".
6. When a real run reaches the email step, Executions shows `awaiting approval`. Approve it to send from your connected mailbox, or reject it to cancel.
7. Pause a rule and create a lead. The run stays queued. Resume, and it runs on the next tick.
8. Sign in as a VIEWER or SALES_REP. The builder is read-only and approve/retry are hidden. The API returns 403 for writes.
