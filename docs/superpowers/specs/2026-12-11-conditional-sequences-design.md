# Conditional Sequence Studio — design

Status: approved by the owner on 2026-12-11. They chose Option A: branches use signals we already have, with no open or click tracking. They also asked that the Automation engine be reused wherever compatible.

## Intent

Sequences stop being a fixed list of emails. Each recipient follows a path that depends on what happens:
- whether they replied;
- what their lead looks like now (status, score, fields);
- whether the rep's call or LinkedIn task got done.

The goal is fewer wasted follow-ups, and the right next touch, including the manual ones.

## Goals

- **React Flow builder.** Uses the same canvas, palette, inspector and validation drawer as Automation.
- **Steps:**
  - Start
  - If / else, on replied, last task completed or overdue, lead status, score, source, owner, job title, company, country, days since update, and has email
  - Wait (minutes, hours or days)
  - Send email from the owner's connected Gmail, Outlook or Microsoft 365 account
  - Phone-call task
  - LinkedIn task
  - Internal follow-up task. Any task can optionally wait until it is done or overdue.
  - Stop
- **Lifecycle:** save draft, activate (publishes a version), pause and resume, duplicate, version history with restore, and "publish changes" on a live sequence. Recipients already in flight keep the version they started on.
- **Enrollment:**
  - manual (leads and contacts, using the existing picker);
  - the Automation action "Enroll in sequence", plus "Remove from sequence";
  - re-enrollment policy: never, or after N days since the last run ended.
- **Automatic stopping:**
  - on reply (default on; when off, the workflow branches on "replied" itself);
  - on suppression;
  - when the lead is deleted, or becomes CONVERTED or LOST (configurable).
- **Safety:**
  - duplicate-email prevention (per-sequence dedup, the workspace suppression list, and optionally skipping people active in another sequence);
  - each step runs at most once;
  - an uncertain send is never retried;
  - retryable failures back off 1, 5 then 30 minutes, then go to review;
  - send window and daily sender limit are shared with linear sequences.
- **History:** a per-recipient step history, shown in Recipients and Activity.
- **Personalization:** `{{FirstName}}` and the other Automation variables, with per-step fallbacks. A missing value with no fallback fails the step visibly and never sends "Hi ,".

## Non-goals (this slice)

- Open or click tracking. The architecture stays ready for it: a disabled "Clicked a link" condition sits in the palette, and step-log `detail` can carry link ids later.
- SMS, or automated LinkedIn sending. LinkedIn steps are manual tasks.
- Threaded replies (follow-ups in the same thread).
- Changing how existing linear sequences run.

## Anti-goals

- Touching a running linear campaign, or rewriting its data.
- A second scheduler, or a second OAuth connection.
- Sends from tests.
- Fabricated metrics.

## Approaches considered

1. **Sequences become Automation rules** (trigger "enrolled"; recipients become `AutomationExecution` rows). This reuses the most code. But the engine is lead-only, and sequence recipients include contacts. It also has no send window, daily limit, per-sequence dedup or Recipients UI. Rejected.
2. **Graph sequences on Sequence Studio's own tables, sharing the engine library.** *(chosen)* Recipients stay in `SequenceRecipient`, so the Recipients tab, dedup index, suppression and limits all keep working. The graph library (validator, interpreter, conditions, personalization) and the canvas components are made generic and shared.
3. **Extend the linear `stepIndex` model with skip rules.** Cheap, but it cannot express real branches or task waits. Rejected.

## Design

**Two modes, one table.**
- `Sequence.config.mode` is `'linear'` (absent means linear) or `'graph'`.
- Linear sequences keep the existing dispatcher exactly as it is. Its claim and auto-complete queries gain `config->>'mode' IS DISTINCT FROM 'graph'`, so they never touch graph recipients.
- The daily sender-limit count adds graph sends, so one mailbox has one limit.

**Storage (additive migration `20261211230000_conditional_sequences`):**
- `SequenceRecipient` gains:
  - `cursor` TEXT (current node);
  - `version` INT (pinned published version);
  - `enrollment` INT default 1;
  - `context` JSONB default `{}` (facts such as `lastTask`);
  - `endedAt` TIMESTAMP(3) (for re-enrollment).
- `SequenceVersion` (sequenceId, version, graph, settings, publishedById, createdAt): unique (sequenceId, version).
- `SequenceStepLog` (recipientId, enrollment, nodeId, nodeType, status, message, detail, attempts, timestamps): unique (recipientId, enrollment, nodeId). This is the at-most-once claim and the history.
- RLS is enabled, as on the other Sequence tables. No existing row changes.

**Config (graph mode)** keeps the existing settings: provider, timezone, sending hours, weekdays, daily limit and event name. It adds:
- `graph` (the draft);
- `publishedVersion`;
- `stopOnReply`;
- `stopOnStatuses`;
- `reenroll` (`{mode:'never'} | {mode:'after_days', days}`);
- `exclusive` (skip people who are active in another sequence).

**Engine library changes.** These are generic, and Automation's behaviour is unchanged:
- **`graph.ts`:** works on any graph shape. Callers pass `isStart` (Automation passes its triggers; sequences pass `'sequence.start'`) and their own completeness checks.
- **`interpreter.ts`:** handlers are keyed by node type, and it gains three optional hooks.
  - `before(node, lead)` runs before conditions and actions. It returns facts to merge, `deferUntil` (wait at this node without consuming an attempt, for the send window or daily limit), or throws `StopRun(reason)`.
  - `hold(node, lead)` runs after an action succeeded, or when its node is already completed. It returns `until` (keep waiting at this node; this is the task wait) or facts.
  - `beforeAction` now runs inside the step's error handling.
- **`conditions.ts`:** adds the `replied` and `lastTask` fields, read from `lead.extra`.

**Runner** (`services/sequence-graph.service.ts`) runs per claimed recipient.
1. Check the owner's permission and that the sender is still the mailbox pinned at launch, as the linear path does.
2. Load the pinned version.
3. Build an `EngineLead`: the fresh lead for lead recipients, or the snapshot for contacts.
4. Apply the stop rules.
5. Run `runGraph` with these hooks.
   - **`before`:** checks for a reply (lazily, once per run, only ahead of a send or a `replied` condition). It also applies stop-on-reply, the suppression and send window, the daily limit, and exclusivity.
   - **`hold`:** checks task status (database only). If the task isn't done, it rechecks every 15 minutes until the due time.
   - **`beforeAction`:** claims the step-log row.
6. Map the outcome onto the recipient (status, cursor, nextAt) and write the step logs.

Statuses:
- `active` (queued or waiting);
- `processing` (5-minute lease; an expired lease returns to `active`, and an interrupted send's `running` row becomes review);
- `completed`;
- `stopped`;
- `replied`;
- `review`. Admin and owner actions: continue past the step, or stop.

**Tasks.** Task nodes insert into `"Task"` with the deterministic id `seq_<recipient>_<enrollment>_<node>`. They set `source='sequence'`, `leadId` (lead recipients), an owner, a due date and a personalized title. `Task` has no notes column, so the title carries the channel, the person and a short note.

**Scheduler.** `/api/sequences/dispatch` drains linear and graph recipients alternately within the same budget. Locally, `npm run cron:dispatch` handles it, unchanged.

**UI.** Graph sequences open a new editor (`components/sequences/*`) with these tabs:
- Builder: the shared `FlowCanvas`, extracted from `AutomationBuilder` and driven by a node catalogue.
- Recipients: enroll, status, step history, continue or stop.
- Activity.
- Versions.
- Settings.

"New sequence" offers the Conditional builder (default) or Simple linear. Linear drafts can be converted; active linear sequences are left as they are.

**RBAC.** Unchanged: sequence ownership rules as today, and workspace isolation via `workspaceId` on every query.

## Left to the builder

- Copy and styling, within the existing tokens.
- Exact recheck intervals, if 15 minutes proves too chatty.
- Palette ordering.
