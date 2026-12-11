# Automation Builder (slice 1 of the sales-engagement upgrade)

## Intent

PrismConnex is becoming one sales workflow: Event Intelligence → prospects → scoring → sequences → outreach → engagement → deals. The owner chose this order of slices: (1) Automation builder, (2) conditional Sequence Studio, (3) persistent scheduler, (4) reply detection, (5) Event Graph linking, (6) analytics. This document covers slice 1 only.

Automation v1 (commit cfc62e5, branch `feat/automation-v1-and-sequence-readiness`) is a form with three triggers, one rule per trigger, and notification-only actions. Its migration `20261208120000_automation_rules` was **never applied** (confirmed by `prisma migrate status` on 2026-12-11), so this slice replaces it instead of stacking a second migration on top.

## Approach (chosen: A)

- **A, chosen.** Each rule's definition is a graph JSON document (trigger → AND/OR conditions → if/else → delays → actions). A pure validator and interpreter run it on the server. New tables hold executions, per-step logs, scheduled jobs and version snapshots. The canvas uses React Flow.
- **B, rejected.** Separate trigger, condition and action tables. Every canvas save would become a multi-row diff, versioning gets harder, and the engine would still rebuild a graph on every run. The execution, log and scheduled-job tables are kept; only the definition lives in JSON.
- **C, rejected.** An external engine (Inngest, Trigger.dev or n8n). It adds a hosted dependency, credentials and a second store of tenant data, and it bypasses the existing RBAC and cron code.

## Goals

1. Visual builder on `/app/automation`: a React Flow canvas with colour-coded nodes, drag from a palette, connections, zoom, mini-map, edit and delete in a side panel, inline validation, save as draft, activate, pause, resume, duplicate, delete, and version history.
2. Server-side engine that never depends on an open browser. It is driven by the existing `CRON_SECRET`-protected dispatch route, which the local `npm run cron:dispatch -- --automations` script or a hosted cron calls.
3. Reliability: idempotent intake (one execution per rule per event key), per-step idempotency (a step that succeeded is never repeated after a crash), leases, bounded retries with backoff, execution logs, re-enrollment rules, loop prevention, and manual approval for sensitive actions.
4. Templates the user customises before activation. Only templates whose triggers exist in this slice are shown.
5. Overview metrics from real rows: active rules, executions succeeded, failed, waiting and awaiting approval, success rate, last successful run and next scheduled run for each rule.

## Non-goals (this slice)

- Sequence enrolment and removal actions, and the prospect-replied, email-received, email-opened/clicked and sequence-completed triggers. These arrive with slices 2–4. They appear in the palette as disabled items labelled "Available with Sequence Studio", never as working features.
- Event-approaching and event-participation conditions (slice 5) and meeting-booked (no meeting-booking data source yet).
- Contact, company and task triggers: no create or complete flows emit them yet. Recorded as gaps.
- Open and click tracking.

## Anti-goals

- No fabricated metrics, fake integrations, or palette items that pretend to work.
- No duplicate sends, notifications or deals from retries, overlapping workers, or a rule re-triggering itself.
- No breaking of lead saves or of existing lead notifications before the migration is applied (v1's "schema missing → legacy behaviour" fallback stays).
- No secrets, tokens or webhook signing secrets ever sent to the client.

## Constraints

- Shared remote Supabase. The migration file is written but applied only after owner approval (`prisma migrate deploy`; never `db push`, `reset` or `dev`). The repository uses raw parameterised SQL, as Sequence Studio and Automation v1 do, so a stale generated client still works.
- Installing `@xyflow/react` is approved by the owner's request. No other new dependencies.
- Tests run on vitest in a node environment with no jsdom, so behaviour lives in pure modules and React components stay thin.
- Multi-tenant: every query is scoped by `workspaceId`. RBAC: VIEWER and above can view; ADMIN creates, edits, activates and approves (as in v1).

## Graph model (`models/automation.ts`, Zod)

`AutomationGraph = { nodes: Node[], edges: Edge[] }`. Each node has an id, a type, a canvas position and type-specific config. Each edge has a source, a target and an optional `branch` of `'yes' | 'no'` (if/else only).

Node types:

| Kind | Types |
|------|-------|
| Trigger (exactly 1) | `lead.created`, `lead.assigned`, `lead.status_changed` (optional from/to), `lead.score_changed` (optional threshold crossed), `lead.follow_up_due`, `deal.created`, `schedule` (daily/weekly at HH:MM in a timezone; runs over leads matching the conditions, capped at 500 per run) |
| Logic | `condition` (if/else; AND/OR groups of `{field, operator, value}`), `delay` (minutes/hours/days, or until a weekday and time) |
| Action | `notify` (in-app, to the lead owner or a chosen member), `internal_email` (email a workspace member), `send_email` (email the lead through the rule owner's connected Gmail/Outlook/M365 via the existing `SequenceService.send`; subject and body support `{{FirstName}}`-style variables with fallbacks), `create_task`, `assign_lead` (a fixed member or round-robin among SALES_REP+ members), `change_status`, `update_lead` (allowlisted fields: jobTitle, companyName, phone, nextFollowUpAt), `score_lead` (point rules → score clamped to 0–100), `create_deal` (reuses `LeadService.convertToDeal`), `webhook` (one of the workspace's existing `WebhookEndpoint`s, signed delivery via `WebhookService`), `stop` |

Condition fields: lead status, score, source, owner, job title, company name, country (where known), days since last update, and has email. Custom CRM fields are a recorded gap: the Lead model has none.

Sensitive actions (`send_email`, `webhook`, `create_deal`, `assign_lead`) have a "require approval" toggle. It defaults to on for `send_email` and `webhook`.

**Validation** (pure, shared later with the Sequence builder): exactly one trigger; every node reachable from it; no cycles; a condition has exactly one `yes` and one `no` edge; other nodes have at most one outgoing edge; config is valid for each type; at most 50 nodes. Activation requires a valid graph. A draft may be invalid.

## Engine

- **Intake** (`AutomationEngine.emit(event)`) is called from `LeadService` (create, update/assign/status/score, convert). For each active rule on that trigger in the workspace it checks the re-enrollment policy (`once per lead` | `once per lead per N days` | `every time`) and inserts an `AutomationExecution` with a unique `(workspaceId, ruleId, eventKey)`, pinned to the rule's published version. Errors never break the lead save. When the schema is missing, v1's legacy notification fallback still applies.
- **Loop prevention:** events caused by automation actions carry `causedBy = executionId` and `depth`. Depth is capped at 3, and a rule never re-enters for the same lead within its own causal chain.
- **Worker** (`AutomationEngine.dispatch`, called by `/api/automations/dispatch`):
  1. Enqueue follow-up-due and schedule occurrences that are due.
  2. Claim executions with `FOR UPDATE SKIP LOCKED` plus a lease. Ready executions are pending ones, waiting ones whose `resumeAt` has passed, and failed ones whose backoff has expired.
  3. Interpret from the execution's cursor node.
  4. Before each action, check for an `AutomationExecutionLog` row unique on `(executionId, nodeId)`. If one already succeeded, skip the action, so a crash never repeats it.
  5. A delay sets status `waiting` and `resumeAt`.
  6. An approval-gated action sets `awaiting_approval`. An ADMIN approves or rejects it in the UI.
  7. A retryable failure backs off 1, 5 and then 30 minutes, at most 3 attempts. A non-retryable failure (lead deleted, validation) fails at once.
  8. The time budget is about 50 s per tick, the same as sequences.
- **Fresh data:** conditions and actions read the current lead, not the trigger snapshot. If the lead is gone, the execution is `skipped`.
- **Pause:** pending and waiting executions of a paused rule are held, and resume when the rule is resumed. Deleting a rule cancels its open executions and keeps their history.
- **Test run:** `POST /api/automations/:id/test {leadId}` runs the interpreter in simulate mode. Actions return "would do X" and nothing is written.
- **Sender identity (my call):** `send_email` and `internal_email` use the mailbox of the admin who last published the rule. If that person has left the workspace or has no connected sender, the step fails with a clear message and is never retried silently. The result is the path taken plus a per-node outcome.
- **Scheduling:** `ScheduledJob` rows (kind, runAt, dedupeKey unique, status, attempts, lease) hold schedule-trigger occurrences, so they survive restarts. Slice 3 generalises this table for sequences.

## Database (one new migration, replaces the unapplied v1 file)

Delete `20261208120000_automation_rules` and add `20261211200000_automation_engine`. It is additive only, with RLS enabled and anon/authenticated access revoked, as in v1.

- `AutomationRule`: id, workspaceId, name, description, status (`draft|active|paused|deleted`), trigger (denormalised for intake lookup), graph JSONB (working copy), publishedVersion int, reentry JSONB, createdById, revision (optimistic locking), timestamps. Index on `(workspaceId, trigger, status)`. No one-per-trigger unique.
- `AutomationRuleVersion`: (ruleId, version) PK, graph JSONB, createdById, createdAt.
- `AutomationExecution`: id, workspaceId, ruleId, version, eventKey, leadId, trigger payload JSONB, status (`pending|running|waiting|awaiting_approval|succeeded|failed|skipped|cancelled`), cursor nodeId, resumeAt, attempts, leaseUntil, depth, causedBy, error, timestamps. Unique `(workspaceId, ruleId, eventKey)`; dispatch index `(status, resumeAt)`.
- `AutomationExecutionLog`: id, executionId, nodeId, nodeType, status, message, detail JSONB, createdAt. Unique `(executionId, nodeId)`.
- `ScheduledJob`: id, workspaceId, kind, runAt, dedupeKey unique, payload JSONB, status, attempts, leaseUntil, lastError, timestamps.
- `Task`: add nullable `leadId` and `source` columns (additive), so automation-created tasks link to their lead.

## Legacy compatibility

`LeadService.leadAlert` keeps the v1 contract. If any active or paused rule exists for `lead.created` or `lead.assigned`, the default alert is suppressed; otherwise it fires as today. The v1 "New lead alert", "Assignment alert" and "Follow-up reminder" become templates.

## Templates (this slice)

New Lead Alert; Lead Scoring; Automatic Lead Assignment (round-robin); Inactive Lead Re-engagement (daily schedule + 14 days since update → task for the owner + optional approval-gated email); Deal Creation (status → QUALIFIED → create deal + notify). Meeting Follow-up, Event Outreach, Prospect Reply Notification and Post-event Follow-up are listed with "Available in a later update" until their triggers exist.

## UI

The `/app/automation` tabs:

- **Overview:** metric cards and a rules table with status, trigger, last success and next run.
- **Builder:** a palette on the left, the canvas in the centre, a node inspector on the right, and a validation drawer. The toolbar has save draft, test run, activate/pause and versions.
- **Templates.**
- **Executions:** filterable history with per-step logs, an approvals queue, and retry for failed executions.

It follows the existing Tailwind tokens (`dark:bg-[#111B2E]`, borders `#22304A`, bracketed font sizes), with loading, empty, error and setup ("database migration pending") states, confirmation dialogs and toasts. Node colours: trigger violet, condition amber, delay slate, action blue, stop red.

## Left to the builder

File layout within the existing layering, the exact styling of nodes, the copy, and the round-robin cursor storage (proposed: in the rule's `reentry` or graph metadata).

## Verification

TDD for the validator, interpreter, re-enrollment, loop guard, idempotent steps and retries. Repository SQL is tested with a mocked prisma, as in v1. Route auth and tenancy are tested. Then TypeScript, lint and `prisma validate`, the full vitest suite, and the browser view of the page. Live SQL waits for migration approval. No live emails or webhooks are sent during development.
