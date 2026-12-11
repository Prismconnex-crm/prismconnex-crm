# Conditional Sequence Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Graph-based (branching) sequences that run alongside the untouched linear sequences, reusing the Automation engine library and canvas.

**Architecture:**
- Graph sequences live in the existing `Sequence` and `SequenceRecipient` tables (`config.mode = 'graph'`), plus two new tables.
- A runner service drives the shared `runGraph` interpreter, using new generic hooks.
- The UI reuses a `FlowCanvas` extracted from the Automation builder.

**Tech Stack:** Next.js 14, TypeScript, Zod 4, Prisma raw SQL, Vitest (node, mocked prisma), `@xyflow/react` 13.

**Spec:** `docs/superpowers/specs/2026-12-11-conditional-sequences-design.md`

## Global Constraints

- Linear sequences keep their dispatcher. The only change to legacy SQL is the `config->>'mode' IS DISTINCT FROM 'graph'` filters, plus graph sends in the daily sender-limit count.
- The migration is additive only: `20261211230000_conditional_sequences`. Rehearse it inside BEGIN…ROLLBACK and apply only with owner approval.
- No email is sent from tests. Prisma and the providers are mocked.
- Automation behaviour must not change: the existing automation tests stay green unmodified, apart from import changes.
- Every repository query is filtered by `workspaceId`. New code uses `UnauthorizedError`/`ForbiddenError` from `lib/http/errors.ts`.
- Steps run at most once (a unique step-log row). An uncertain send is never retried. Retries back off 1, 5 then 30 minutes, with 3 attempts, then go to review.

## Review Focus

1. **A paused graph sequence:** no claims are made, and resuming continues from the cursor.
2. **Publishing changes while recipients are mid-run:** they keep their pinned version, and a cursor missing from that version goes to review, not a crash.
3. **The send window closes mid-run:** the email node defers to the next window without consuming an attempt.
4. **A contact recipient (no lead):** lead conditions evaluate as empty, the task has no `leadId`, and nothing throws.
5. **Re-enrollment of a recipient who replied or was suppressed:** refused.

---

### Task 1: Generic graph library

**Files:** modify `lib/automation/graph.ts`, `lib/automation/interpreter.ts`, `lib/automation/conditions.ts`, `models/automation.ts` (export `conditionGroupSchema(fields)`); tests in `tests/integration/automation-graph.test.ts`, `automation-interpreter.test.ts` and `automation-conditions.test.ts`.

**Produces:**
- `GraphLike = { nodes: {id,type,position,config}[]; edges: AutomationEdge[] }`.
- `validateGraph(graph, opts?: { isStart?: (type) => boolean; checks?: (graph) => GraphError[] })`. The defaults are Automation's.
- `triggerOf(graph, isStart?)` and `nextNodeId(graph, …)` take any `GraphLike`.
- `runGraph({ …, isStart?, before?, hold? })`:
  - `before(node, lead) → { facts?: Record<string,string>; deferUntil?: Date; message?: string } | void`;
  - `hold(node, lead) → { until?: Date; facts?; message? } | void`;
  - `StopRun(message, outcome = 'stopped')`.
  - The outcome adds `status: 'stopped'` with `stopReason`, and defers are `status: 'waiting'` with `cursor = node.id`.
- `conditions.ts`: field `replied` (true when `extra.replied === 'true'`) and field `lastTask` (from `extra.lastTask`).

**Tests:**
- `before` facts reach a later condition.
- `deferUntil` returns waiting at the same node and does not run the handler.
- `hold.until` waits at a completed node.
- `hold` facts continue the run.
- `StopRun` from `before` stops the run.
- `beforeAction` throwing an `ActionError` with `mayHaveRun` → uncertain.
- The validator with a custom `isStart` accepts a `sequence.start` graph.
- A condition on `replied`/`lastTask` evaluates.

---

### Task 2: Sequence graph model

**Files:** create `models/sequence-graph.ts`, `lib/sequences/graph.ts`; test `tests/integration/sequence-graph-model.test.ts`.

**Produces:**
- `SEQUENCE_NODE_TYPES`: `sequence.start`, `condition`, `delay`, `send_email`, `call_task`, `linkedin_task`, `internal_task`, `stop`.
- `FUTURE_SEQUENCE_NODE_TYPES`: `clicked_link`.
- `SEQUENCE_CONDITION_FIELDS` = the Automation fields plus `replied` and `lastTask`.
- `SequenceGraphSchema`.
- `SequenceGraphSettingsSchema`: `stopOnReply` (default true), `stopOnStatuses` (default `['CONVERTED','LOST']`), `reenroll`, `exclusive` (default true).
- `GraphSequenceDraftSchema`: the existing settings fields, plus `graph`, `mode: 'graph'` and `recipients`.
- `validateSequenceGraph(graph)`. It wraps `validateGraph`, with completeness checks:
  - an email needs a subject and body;
  - a task needs a title;
  - at least one action is required.
- `linearToGraph(steps)`: converts a linear sequence's steps.
- `BLANK_SEQUENCE_GRAPH()`.
- `SEQUENCE_TEMPLATE_GRAPH()`: email → wait 3 days → replied? no → call task (wait) → completed? → email / internal task.

**Tests:**
- Schema accepts the template.
- `linearToGraph` round-trips 3 steps, with waits between emails.
- Validation errors for a missing subject and for no actions.
- Click-tracking appears as a future type only.

---

### Task 3: Migration, schema and repository

**Files:** create `prisma/migrations/20261211230000_conditional_sequences/migration.sql` and `repositories/sequence-graph.repository.ts`; modify `prisma/schema.prisma` and `repositories/sequence.repository.ts` (mode filters and shared limit count); test `tests/integration/sequence-graph-repository.test.ts`, keeping `sequence*.test.ts` green.

**Produces** (`SequenceGraphRepository`):
- **Versions:** `publish(tx-safe)`, `versions`, `version(sequenceId, n)`.
- **Recipients:**
  - `enroll(workspaceId, sequence, recipients[], startNode, version) → {added, skipped:{email,reason}[]}`. It dedups per sequence, honours suppression and `exclusive`, and handles re-enrollment through `reenroll`.
  - `claim() → GraphClaim | null`: a 5-minute lease, `FOR UPDATE SKIP LOCKED`, active graph sequences only, and expired leases revived.
  - `completedNodes`, `claimStep(recipient, node) → boolean` (a failed row can be retaken; an expired `running` row on `send_email` raises "interrupted"), `logStep`, `finish(claim, patch)`, `history(recipientId)`, `sentToday(owner, provider)`.
  - `setRecipientStatus(workspaceId, id, from[], to, note)`.

**Tests:**
- The claim SQL filters `mode='graph'` and the sequence status.
- The legacy claim SQL now contains `IS DISTINCT FROM 'graph'`.
- `enroll` skips suppressed and duplicate emails.
- Re-enrollment is refused for replied recipients.
- `claimStep` uses `ON CONFLICT … WHERE status='failed'`.

---

### Task 4: Runner and dispatch

**Files:** create `services/sequence-graph-runner.ts`; modify `services/sequence-dispatch.service.ts` (alternate with graph claims); test `tests/integration/sequence-graph-runner.test.ts`.

**Behaviour:** as in the spec's Runner section.
- Email handler: `renderTemplate` with fallbacks, plus the legacy footer; `SequenceService.send` as `rate_limited` → retryable, anything else → `mayHaveRun`.
- Task handlers: raw-SQL insert with the deterministic id, `ON CONFLICT DO NOTHING`.

**Tests:**
- The happy path sends once and finishes `completed`.
- A reply with `stopOnReply` → `replied`, no send, and the owner is notified.
- A reply with `stopOnReply` off → branches on the yes path.
- Outside the window → `active` with `nextAt` at the window, and no send.
- The daily limit is deferred.
- The task wait rechecks, then continues on completed or overdue.
- An uncertain send → review.
- A contact recipient works.
- The lead turning CONVERTED → stopped.
- The sender changed → review.
- A cursor missing from the version → review.

---

### Task 5: Lifecycle service and routes

**Files:** create `services/sequence-graph.service.ts` and `app/api/sequences/graph/route.ts` (POST create), plus these routes under `app/api/sequences/graph/[id]/`:
- `route.ts`: GET detail, PATCH save draft;
- `actions/route.ts`: activate | publish | pause | resume | duplicate | restore;
- `versions/route.ts`;
- `recipients/route.ts`: POST enroll, PATCH continue | stop | remove;
- `history/route.ts`.

Test `tests/integration/sequence-graph-service.test.ts`.

**Rules:**
- Owner-only writes, as `SequenceService.owned`, at SALES_REP and above. Workspace members can read, as today.
- Activation requires a valid graph and a ready sender, and pins `connectionId`/`senderEmail`.
- Publish creates version N+1.
- Pause and resume flip `Sequence.status`.
- Duplicate creates a draft copy.
- Restore copies a version into the draft.
- Enroll requires `active`.

**Tests:**
- Activating an invalid graph → 422 with the errors.
- A non-owner write → 403.
- Publish increments the version.
- Enroll on a draft → 409.
- Continue resumes from the next node.

---

### Task 6: Automation enrollment actions

**Files:** modify `models/automation.ts` (move `enroll_sequence`/`remove_from_sequence` from future to real; config `{ sequenceId }`), `services/automation-actions.ts`, `lib/automation/canvas.ts` and `components/automation/node-inspector.tsx`; tests in `automation-actions.test.ts`.

**Tests:**
- Enroll calls `SequenceGraphRepository.enroll` for the lead, and is skipped when the sequence is inactive.
- Remove stops active recipients for the lead's email.
- Simulate mode returns "Would …".

---

### Task 7: UI

**Files:**
- Create `components/automation/flow-canvas.tsx` (extracted, catalogue-driven).
- Create `lib/sequences/canvas.ts` (sequence palette, labels and summaries).
- Create `components/sequences/{sequence-graph-editor,sequence-node-inspector,sequence-recipients-panel}.tsx`.
- Modify `automation-builder.tsx`, `flow-nodes.tsx`, `node-palette.tsx` and `node-inspector.tsx` (ConditionEditor field list as a prop).
- Modify `components/crm/sequence-section.tsx`: open graph sequences in the new editor; a mode choice on create; convert a linear draft.

**Verification:** tsc and lint are clean, and the canvas tests are green.

---

### Task 8: Docs and verification

- Update `docs/sequence-studio-setup.md` and CLAUDE.md.
- Run tsc, lint, `prisma validate`, the full vitest suite and the production build (into `.next-verify`, then removed).
- Rehearse the migration in a rolled-back transaction, then ask the owner before deploying.
