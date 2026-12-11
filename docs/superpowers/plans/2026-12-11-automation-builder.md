# Automation Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Automation v1's form with a graph-based visual builder and a durable, idempotent server-side engine.

**Architecture:** A rule's definition is graph JSON, validated and interpreted by pure modules in `lib/automation/`. `repositories/automation.repository.ts` stores rules, versions, executions, logs and scheduled jobs with raw parameterised SQL. `services/automation.service.ts` owns RBAC, the lifecycle and the dispatch worker. `services/automation-actions.ts` performs side effects through existing services (LeadService, NotificationService, SequenceService.send, WebhookService). The UI is a React Flow canvas whose behaviour lives in pure, node-tested helpers.

**Tech Stack:** Next.js 14 App Router, TypeScript, Zod 4, Prisma `$queryRaw`/`$executeRaw` on PostgreSQL, Vitest (node), Tailwind, `@xyflow/react` (new, approved).

**Spec:** `docs/superpowers/specs/2026-12-11-automation-builder-design.md`

## Global Constraints

- Branch `feat/automation-builder` (based on `cfc62e5`). Never push, and never run `prisma migrate deploy`, `db push`, `migrate reset` or `migrate dev`.
- The only new dependency is `@xyflow/react`.
- Every SQL statement filters by `workspaceId` (or by a row already resolved under a workspace) and uses tagged-template parameters. No string-built SQL.
- Roles: VIEWER+ reads; ADMIN writes, activates, approves and retries (`authorize(tenant, Role.ADMIN)`).
- Retry backoff is 1, 5 and then 30 minutes, with at most 3 attempts. The execution lease is 5 minutes. The dispatch budget is 50 000 ms and 200 claims.
- Loop guard: depth cap 3; a rule never re-enters for the same lead within its own causal chain.
- Graph: at most 50 nodes; exactly one trigger; acyclic; all nodes reachable; a condition has exactly one `yes` and one `no` edge; every other node has ≤1 outgoing edge.
- The schedule trigger processes ≤500 leads per occurrence.
- Errors from automation must never fail a lead save. When the schema is missing (`automationSchemaMissing`), v1's legacy alert behaviour applies.
- Tests never contact the database, a mailbox or a webhook URL.
- Styling uses existing tokens: `dark:bg-[#111B2E]`, borders `#22304A`, bracketed font sizes. Node colours: trigger violet, condition amber, delay slate, action blue, stop red.

## Review Focus

1. **Overlapping workers or a crash mid-execution.** No action runs twice: Task 3 (interpreter skips completed nodes) and Task 5 (unique log claim) pin this.
2. **A rule whose action changes the lead and so re-fires its own trigger** (for example, change_status inside a status_changed rule). The rule must stop at the causal-chain check: Task 4 and Task 8.
3. **A rule edited or paused while executions are waiting.** Waiting executions keep their pinned version, and paused ones are held rather than run: Task 7.
4. **A lead deleted, or an owner removed from the workspace, between trigger and step.** The execution is `skipped` with a clear message and is not retried: Tasks 6 and 7.
5. **Migration not yet applied.** The page shows the setup state, lead saves succeed and the legacy alerts still fire: Tasks 8 and 9.

---

### Task 1: Graph model and validator

**Files:**
- Modify (rewrite): `models/automation.ts`
- Create: `lib/automation/graph.ts`
- Delete: `lib/automation/rules.ts` (move `automationSchemaMissing` into `lib/automation/graph.ts`, and update the import in `lib/automation/http.ts`)
- Test: `tests/integration/automation-graph.test.ts` (replaces `automation-rules.test.ts`, which is deleted)
- Also: `npm install @xyflow/react` (records it in package.json and the lockfile)

**Interfaces:**
- Produces in `models/automation.ts`:
  - `TRIGGER_TYPES = ['lead.created','lead.assigned','lead.status_changed','lead.score_changed','lead.follow_up_due','deal.created','schedule'] as const`, and `FUTURE_TRIGGER_TYPES = ['sequence.replied','email.received','email.engaged','sequence.completed','event.approaching','meeting.booked','task.completed','contact.created','company.created']`, which appear in the palette as disabled items.
  - `ACTION_TYPES = ['notify','internal_email','send_email','create_task','assign_lead','change_status','update_lead','score_lead','create_deal','webhook','stop'] as const`, and `FUTURE_ACTION_TYPES = ['enroll_sequence','remove_from_sequence']`.
  - `SENSITIVE_ACTIONS = ['send_email','webhook','create_deal','assign_lead']`, with approval on by default for `send_email` and `webhook`.
  - `ConditionRule = {field: ConditionField, operator: 'eq'|'neq'|'gt'|'gte'|'lt'|'lte'|'contains'|'not_contains'|'is_empty'|'is_not_empty'|'in', value?: string|number|string[]}`.
  - `ConditionGroup = {combinator:'and'|'or', rules: (ConditionRule|ConditionGroup)[]}`. Nesting depth is ≤3.
  - `ConditionField = 'status'|'score'|'source'|'ownerId'|'jobTitle'|'companyName'|'country'|'daysSinceUpdate'|'hasEmail'`.
  - `AutomationNode` is a discriminated union on `type`: `{id, type, position:{x,y}, config}`. The config is per-type Zod (the trigger config holds `from/to` statuses, the score threshold, or the schedule `{frequency:'daily'|'weekly', time:'HH:MM', weekdays:number[], timezone}` plus an optional entry `conditions: ConditionGroup`; condition → `ConditionGroup`; delay → `{amount:int 1..365, unit:'minutes'|'hours'|'days'}`; each action holds its own fields plus `requireApproval?: boolean`).
  - `AutomationEdge = {id, source, target, branch?:'yes'|'no'}`; `AutomationGraph = {nodes, edges}`.
  - `ReentryPolicy = {mode:'once'|'cooldown'|'always', cooldownDays?: int 1..365}`.
  - `RuleInputSchema = {name 1..100, description ≤500 optional, graph: AutomationGraphSchema, reentry: ReentryPolicy}`; `RuleUpdateSchema = RuleInputSchema & {expectedRevision:int}`.
  - DTO types: `AutomationRuleDTO`, `AutomationExecutionDTO`, `ExecutionLogDTO`, `AutomationOverviewDTO`.
- Produces in `lib/automation/graph.ts`:
  - `validateGraph(graph: AutomationGraph): {valid: boolean; errors: {nodeId?: string; message: string}[]}`
  - `triggerOf(graph): TriggerNode | null`
  - `nextNodeId(graph, nodeId, branch?: 'yes'|'no'): string | null`
  - `automationSchemaMissing(error: unknown): boolean`, unchanged from v1.

- [ ] **Step 1: Write failing tests** in `automation-graph.test.ts`:
  - `accepts trigger→condition(yes:notify,no:create_task)` → `valid === true`.
  - `rejects zero or two triggers` → the errors contain `'Exactly one trigger is required'`.
  - `rejects a cycle` (an action edge back to the condition) → `'Workflow contains a loop'`, naming a node.
  - `rejects an unreachable node` → error `nodeId` equals the orphan's id.
  - `rejects a condition missing its no branch` → `'Condition needs both Yes and No paths'`.
  - `rejects two outgoing edges from an action`.
  - `rejects 51 nodes`.
  - `rejects an invalid delay config through the schema` → `AutomationGraphSchema.safeParse(...).success === false`.
  - `nextNodeId follows the yes/no branch`.
- [ ] **Step 2:** Run `npx vitest run tests/integration/automation-graph.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the models and `graph.ts`. Cycle detection uses DFS with white/grey/black colouring. Then install `@xyflow/react`.
- [ ] **Step 4:** Run the test again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(automation): graph model and validator`.

### Task 2: Conditions and personalisation

**Files:**
- Create: `lib/automation/conditions.ts`, `lib/automation/personalize.ts`
- Test: `tests/integration/automation-conditions.test.ts`

**Interfaces:**
- `EngineLead = {id, workspaceId, fullName, email, phone, jobTitle, companyName, country: string|null, ownerId, ownerName: string|null, status, source, score: number, nextFollowUpAt: string|null, updatedAt: string}` (exported from `models/automation.ts`).
- `evaluateConditions(group: ConditionGroup | undefined, lead: EngineLead, now: Date): boolean` returns true for undefined or empty rules.
- `PERSONALIZATION_VARIABLES = ['FirstName','LastName','FullName','CompanyName','JobTitle','Industry','EventName','EventDate','Location','SalesRepName']`.
- `renderTemplate(text: string, lead: EngineLead, fallbacks: Record<string,string>): {text: string; missing: string[]}`. A missing value with no fallback stays unrendered and is listed in `missing`.

- [ ] **Step 1: Write failing tests:**
  - `and/or nesting` evaluates correctly.
  - `daysSinceUpdate gte 14` is true for a lead updated 15 days before `now`.
  - `contains` is case-insensitive.
  - `is_empty` matches null.
  - `renderTemplate('Hi {{FirstName}}', {fullName:'Ana Ruiz'})` → `'Hi Ana'`.
  - `{{Industry}}` with fallback `{Industry:'your sector'}` → the fallback text.
  - `{{EventName}}` with no fallback → `missing` equals `['EventName']`.
  - Unknown variables are left as-is and listed in `missing`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `FirstName` and `LastName` are split from `fullName` on the first space. `Industry`, `EventName`, `EventDate` and `Location` read optional `lead.extra?.[key]` (the `extra?: Record<string,string>` field on `EngineLead`), which is empty until slice 5.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 3: Interpreter

**Files:**
- Create: `lib/automation/interpreter.ts`
- Test: `tests/integration/automation-interpreter.test.ts`

**Interfaces:**
- `ActionResult = {status:'succeeded'|'skipped', message: string, detail?: unknown}`.
- `ActionError extends Error` has `{retryable: boolean}`.
- `ActionHandlers = {[K in ActionType]?: (node, ctx: {lead: EngineLead, executionId: string, simulate: boolean}) => Promise<ActionResult>}`.
- `runGraph(input: {graph, startAt: string, lead: EngineLead, completed: ReadonlySet<string>, approved: ReadonlySet<string>, handlers, executionId, simulate: boolean, now: Date, beforeAction?: (nodeId) => Promise<boolean>}): Promise<RunOutcome>`.
- `RunOutcome = {status:'succeeded'|'waiting'|'awaiting_approval'|'failed'|'stopped', cursor: string|null, resumeAt?: Date, retryable?: boolean, error?: string, steps: StepRecord[]}`.
- `StepRecord = {nodeId, nodeType, status:'succeeded'|'skipped'|'failed'|'branch'|'waiting'|'awaiting_approval', message, detail?}`.
- `beforeAction` is the hook that claims the per-node log row. When it returns false, a concurrent or earlier worker already did the step, so the interpreter treats the node as completed.

- [ ] **Step 1: Write failing tests:**
  - `branches on condition` → the yes path's steps run and the no path's don't.
  - `delay returns waiting with resumeAt = now + 3 days and cursor = next node`.
  - `starting at the node after a delay continues`.
  - `requireApproval action without approval → awaiting_approval, cursor = that node, handler not called`.
  - `approved set lets it run`.
  - `completed node is not re-executed (handler call count 0)`.
  - `beforeAction false skips the handler`.
  - `stop ends with 'stopped'`.
  - `ActionError(retryable:true) → failed + retryable true, cursor = failing node`.
  - `simulate passes simulate:true and never waits` (a delay in simulate mode records `waiting` and continues).
  - `missing handler for a future action → failed, retryable false`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as a loop from `startAt`. When `startAt` is the trigger, step to its next node. Cap the walk at the node count + 1 as a safety net.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 4: Policy: event keys, re-entry, loop guard, schedule times, backoff

**Files:**
- Create: `lib/automation/policy.ts`
- Test: `tests/integration/automation-policy.test.ts`

**Interfaces:**
- `AutomationEvent = {workspaceId, trigger: TriggerType, lead: EngineLead, previous?: {status?: string, score?: number, ownerId?: string|null}, occurredAt: string, causedBy?: {executionId: string, ruleId: string, chain: string[], depth: number}, dealId?: string, occurrenceKey?: string}`.
- `eventKeyFor(event, ruleId, policy: ReentryPolicy, now: Date): string`:
  - `once` → `lead:<id>`
  - `cooldown` → `lead:<id>:<floor(epochDays/cooldownDays)>`
  - `always` → `lead:<id>:<trigger>:<occurredAt>`, or `:<occurrenceKey>` for schedule triggers.
- `triggerMatches(triggerNode, event): boolean` covers the status from/to filter, the score threshold crossed upward (`previous.score < t <= lead.score`) and the entry conditions.
- `loopBlocked(event, ruleId): boolean` is true when `depth >= 3` or `chain` includes `ruleId`.
- `nextOccurrence(schedule, after: Date): Date` is timezone-aware, walking real UTC minutes the way `nextSendTime` in `lib/sequences/workflow.ts` does.
- `retryDelayMs(attempt: number): number` returns 60 000, 300 000, then 1 800 000.

- [ ] **Step 1: Write failing tests**, one per function. Include these cases:
  - Cooldown buckets differ across the 7-day boundary.
  - A chain that includes the rule is blocked.
  - Depth 3 is blocked.
  - Daily 09:00 Asia/Kolkata after 10:00 IST → the next day at 03:30Z.
  - Weekly Monday only.
  - A score threshold of 50 does not fire on 60→70.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 5: Migration, schema and repository

**Files:**
- Delete: `prisma/migrations/20261208120000_automation_rules/`
- Create: `prisma/migrations/20261211200000_automation_engine/migration.sql`
- Modify: `prisma/schema.prisma`: replace the `AutomationRule`/`AutomationRun` models, add `AutomationRuleVersion`, `AutomationExecution`, `AutomationExecutionLog` and `ScheduledJob`, add `Task.leadId String?` and `Task.source String?`, and add the back-relations on `Workspace`.
- Modify (rewrite): `repositories/automation.repository.ts`
- Test: `tests/integration/automation-repository.test.ts` (rewritten)

**Interfaces** (`AutomationRepository`, all static):
- `list(workspaceId)`, `get(workspaceId, id)`
- `create(workspaceId, userId, input, trigger)`
- `update(workspaceId, id, input, trigger, expectedRevision)`: throws `ConflictError` on a revision mismatch and `NotFoundError` when the rule is missing.
- `setStatus(workspaceId, id, status, expectedRevision)`
- `publish(workspaceId, id, userId)`: inserts a version row, sets `publishedVersion` and `publishedById`, and returns the new version number.
- `versions(workspaceId, id)`, `version(ruleId, version)`
- `softDelete(workspaceId, id)`: also sets open executions to `cancelled`.
- `activeRulesFor(workspaceId, trigger)`
- `hasOwningRule(workspaceId, trigger)`: active or paused.
- `enqueue({workspaceId, ruleId, version, eventKey, leadId, payload, depth, causedBy})`: `ON CONFLICT DO NOTHING`; returns the id or null.
- `claim()`: candidates are `pending`, or `waiting` with `resumeAt<=now`, or `failed AND retryable AND resumeAt<=now AND attempts<3`, or `running AND leaseUntil<now`. Only executions whose rule is not paused are eligible. Uses `FOR UPDATE SKIP LOCKED LIMIT 1`, sets `running`, `attempts+1` (only when resuming from failed or a lease timeout) and a 5-minute lease.
- `claimStep(executionId, nodeId, nodeType)`: `INSERT ... ON CONFLICT DO NOTHING RETURNING`, so true means this worker owns the step.
- `completedNodes(executionId)`, `approvedNodes(executionId)`
- `logStep(executionId, step)`: updates the claimed row's status, message and detail.
- `finish(execution, patch:{status, cursor, resumeAt?, error?, retryable?})`: guarded by `status='running' AND leaseUntil` matching the claim.
- `decideApproval(workspaceId, executionId, nodeId, approve, userId)`
- `retry(workspaceId, executionId)`: only from `failed`.
- `history(workspaceId, filter:{ruleId?, status?, limit≤100, before?})`, `logs(workspaceId, executionId)`
- `stats(workspaceId)` returns per-status counts and `lastSuccessAt` per rule.
- `currentLead(workspaceId, leadId): EngineLead|null`: joins the owner's name.
- `leadsForSchedule(workspaceId, limit 500)`
- `dueFollowUps(limit 100)`
- `publisherTenant(workspaceId, userId): TenantContext|null`, using the same shape as `SequenceRepository.ownerTenant`.
- `ScheduledJob` methods: `upsertJob(workspaceId, kind, dedupeKey, runAt, payload)`, `claimJob()`, `finishJob(id, status, error?)`, `nextJobFor(workspaceId, ruleId)`.

Migration rules:
- Additive only.
- CHECK constraints only on `status` columns. Triggers are validated in the app, so an older build stays compatible.
- Indexes: `AutomationExecution(workspaceId, ruleId, eventKey)` UNIQUE; `(status, resumeAt)`; `(workspaceId, createdAt DESC)`. `AutomationExecutionLog(executionId, nodeId)` UNIQUE. `ScheduledJob(dedupeKey)` UNIQUE and `(status, runAt)`. `AutomationRule(workspaceId, trigger, status)`.
- RLS enabled, and anon/authenticated access revoked, using the same `DO $$` block as v1.
- The `Task` change is `ADD COLUMN IF NOT EXISTS`.

- [ ] **Step 1: Write failing tests** (mocked prisma, same harness as v1):
  - Every read and write includes `"workspaceId"=?` and parameterises ids, including an injection string.
  - `claim` SQL contains `FOR UPDATE SKIP LOCKED`, `attempts < 3`, `INTERVAL '5 minutes'` and a paused-rule exclusion.
  - `claimStep` uses `ON CONFLICT ("executionId","nodeId") DO NOTHING`.
  - `enqueue` uses `ON CONFLICT ("workspaceId","ruleId","eventKey") DO NOTHING`.
  - `update` with a stale revision → 409.
  - `softDelete` cancels `pending|waiting|awaiting_approval|failed` executions.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Write the migration, update the schema and implement the repository. Run `npx prisma validate` and expect "is valid". Run `npx prisma format`. Do **not** generate the client against the database. `npx prisma generate` only rewrites `node_modules`, so it's allowed if the types are needed.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 6: Action handlers

**Files:**
- Create: `services/automation-actions.ts`
- Modify: `services/webhook.service.ts`: add the public `async sendToEndpoint(endpointId: string, event: string, data: unknown): Promise<{status: 'SUCCEEDED'|'FAILED', errorMessage?: string|null}>` (it reuses `requireEndpoint` and `deliver`).
- Test: `tests/integration/automation-actions.test.ts`

**Interfaces:**
- `buildActionHandlers(ctx: {tenant: TenantContext /* publisher */, rule: AutomationRuleDTO, causedBy: AutomationEvent['causedBy']}): ActionHandlers`.

Each handler, in simulate mode, returns `{status:'succeeded', message:'Would …'}` without calling dependencies:

| Handler | Behaviour |
|---------|-----------|
| `notify` | `NotificationService.createSystem(workspaceId, recipient, {type:'task.reminder' or 'lead.created', eventKey:`automation:${executionId}:${nodeId}`, ...})`. The recipient is the lead owner or `config.userId`; no owner → `skipped`. |
| `internal_email` / `send_email` | Render with `renderTemplate`. Missing variables → non-retryable error listing them. Send with `SequenceService.send(tenant, config.provider, to, {subject, body})`. A `rate_limited` code is retryable; any other send error is non-retryable with "Send result is uncertain…" (the same policy as sequence dispatch). `send_email` skips leads with no email or a suppressed address (`SequenceSuppression`). |
| `create_task` | `prisma.task.create` with `{workspaceId, ownerId, title, dueAt: now+config.dueInDays, leadId, source:'automation'}`. Uses a deterministic id `auto_${executionId}_${nodeId}`, so a retry gets a P2002 error and treats it as succeeded. |
| `assign_lead` | Takes `config.mode: 'user'|'round_robin'`. Round-robin chooses among SALES_REP+ members, ordered by userId, starting after the rule's stored cursor (in `AutomationRule.graph.meta.rrCursor`, updated atomically by `AutomationRepository.advanceRoundRobin(ruleId, members)`). Then calls `new LeadService(tenant, causedBy).update(leadId, {ownerId})`. |
| `change_status` / `update_lead` / `score_lead` | Go through `LeadService.update`. `score_lead` sums the `config.rules[{conditions, points}]` that match, adds them to `config.base`, and clamps to 0–100. |
| `create_deal` | `LeadService.convertToDeal(leadId, {dealName: renderTemplate(config.dealName), amount: config.amount})`. A lead that is already converted → `skipped`. |
| `webhook` | `new WebhookService(tenant).sendToEndpoint(config.endpointId, 'automation.action', {ruleId, lead: {id, status}})`. A `FAILED` result is retryable. |
| `stop` | Handled by the interpreter, not here. |

- `NotFoundError` from a lead (it was deleted) → `ActionError` with `retryable: false` and the message "Lead no longer exists".

- [ ] **Step 1: Write failing tests** with the services mocked: one per handler, covering simulate mode, the happy path, deterministic task id duplicate → succeeded, missing variable → non-retryable, rate_limited → retryable, and suppression → skipped.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Add the optional constructor parameter to `LeadService`: `constructor(tenant, private automation?: AutomationEvent['causedBy'])` (defined in Task 8, but the signature is fixed here).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 7: Automation service: lifecycle, engine and test runs

**Files:**
- Modify (rewrite): `services/automation.service.ts`
- Test: `tests/integration/automation-service.test.ts` (rewritten); delete `automation-notification.test.ts` and fold its preference-respecting cases into Task 6's notify tests.

**Interfaces** (`AutomationService`, static):
- `overview(tenant): AutomationOverviewDTO`: rules plus stats, `lastSuccessAt`, `nextRunAt` (from `nextJobFor` or from waiting executions), and `canManage`.
- `create(tenant, input)`, `update(tenant, id, input)`: both validate with Zod and derive `trigger` from the graph. An invalid graph saves as a draft but never activates.
- `activate(tenant, id, expectedRevision)`:
  1. Requires `validateGraph(...).valid`, else `BadRequestError` with the errors.
  2. Publishes a version.
  3. Sets the status to active.
  4. For a schedule trigger, upserts the next `ScheduledJob` with `dedupeKey: schedule:${ruleId}:${iso}`.
- `pause`, `resume`, `duplicate` (the copy is a draft named "Copy of …"), `remove`, `versions`, `restoreVersion(tenant, id, version)` (copies the version into the working graph).
- `executions(tenant, filter)`, `executionLogs(tenant, id)`, `decide(tenant, executionId, nodeId, approve)`, `retry(tenant, executionId)`.
- `testRun(tenant, id, leadId)`: uses the working graph and `simulate: true`, and returns the `RunOutcome`.
- `emit(event: AutomationEvent): Promise<{owned: boolean}>`:
  1. If `loopBlocked`, skip that rule.
  2. For each active rule where `triggerMatches`, enqueue with `eventKeyFor`.
  3. `owned` means `hasOwningRule` (for legacy suppression).
  4. Catches every error and logs it without personal data. Schema missing → `{owned:false}`; any other error → `{owned:true}` (v1 semantics).
- `dispatch({budgetMs=50_000, maxClaims=200})`:
  1. Run due ScheduledJobs. For each, enqueue executions for `leadsForSchedule` that match the trigger's entry conditions, with `occurrenceKey` = the run time ISO, then schedule the next occurrence.
  2. Enqueue due follow-ups.
  3. Claim executions and run each: load the pinned version graph, `publisherTenant` (missing → `skipped` "Rule publisher is no longer a workspace member"), `currentLead` (missing → `skipped`), and the completed/approved sets. Call `runGraph` with `beforeAction = claimStep`, log the steps, then `finish`.
  4. Mapping: `failed` + retryable + attempts<3 → `failed`, retryable, `resumeAt = now + retryDelayMs(attempts)`; otherwise `failed` final. `stopped` → `succeeded` with the message "Stopped by workflow".
  5. Returns `{jobs, followUps, processed}`.

- [ ] **Step 1: Write failing tests** (repository, handlers and LeadService mocked):
  - A VIEWER cannot create (403). An ADMIN can.
  - Activating an invalid graph → 400 listing the errors.
  - Activate publishes and schedules the next job for a schedule trigger.
  - `emit` skips a loop-blocked rule.
  - `emit` returns `owned:false` on schema missing.
  - `dispatch` maps a retryable failure to a backoff `resumeAt`, and a third failure becomes final.
  - A deleted lead → skipped.
  - A missing publisher → skipped.
  - Waiting resumes at the cursor.
  - `testRun` writes nothing (repository write mocks not called).
  - Approve resumes; reject cancels with the message "Rejected by <email>".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 8: Lead service wiring

**Files:**
- Modify: `services/lead.service.ts`: the constructor takes the optional `automation` causation. Emit `lead.created` (in create), `lead.assigned` / `lead.status_changed` / `lead.score_changed` (in update, with `previous`) and `deal.created` (in convertToDeal). Each emit carries `causedBy` when present. `leadAlert` keeps the legacy fallback when `!owned`.
- Modify: `repositories/lead.repository.ts` only if the update needs to return `score` and `country`.
- Test: `tests/integration/lead-automation.test.ts` (updated)

- [ ] **Step 1: Write failing tests:**
  - A status change emits `lead.status_changed` with `previous.status`.
  - A score change emits with `previous.score`.
  - A save where emit throws still returns the lead.
  - With no owning rule, the legacy `lead.assigned` notification is still created.
  - With an owning rule, the legacy notification is suppressed.
  - An update made inside automation carries `causedBy` with depth+1 and the chain extended.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 9: API routes

**Files** (all under `app/api/automations/`):
- `route.ts`: GET overview, POST create.
- `[id]/route.ts`: GET, PATCH, DELETE.
- `[id]/actions/route.ts`: POST `{action:'activate'|'pause'|'resume'|'duplicate'|'restore', expectedRevision?, version?}`.
- `[id]/versions/route.ts`: GET.
- `[id]/test/route.ts`: POST `{leadId}`.
- `executions/route.ts`: GET `?ruleId&status&before`.
- `executions/[id]/route.ts`: GET logs; POST `{action:'approve'|'reject'|'retry', nodeId?}`.
- `dispatch/route.ts`: call `AutomationService.dispatch()`.
- Modify `lib/automation/http.ts` so that the import comes from `graph.ts`.

Tests go in `tests/integration/automation-routes.test.ts` (rewritten).

- [ ] **Step 1: Write failing tests:**
  - Unauthenticated → 401 on every route.
  - Dispatch without or with the wrong bearer → 401.
  - Schema missing → 503 with `setupRequired: true`.
  - An invalid body → 400.
  - A cross-workspace id → 404 (the service is mocked to throw `NotFoundError`).
  - Every response carries `Cache-Control: private, no-store` on GET.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement the thin controllers: `automationTenant()` → `validateBody` → service → `jsonOk` / `automationError`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 10: Builder UI

**Files:**
- Create: `lib/automation/canvas.ts` (pure)
  - `toFlow(graph) → {nodes, edges}` for React Flow.
  - `fromFlow(nodes, edges) → AutomationGraph`.
  - `canConnect(graph, source, target, sourceHandle) → {ok: boolean, reason?: string}`: rejects self-links, cycles, a second edge from a non-condition node, a duplicate branch, and edges into the trigger.
  - `PALETTE: {group, type, label, color, disabled?: string}[]`.
  - `defaultConfig(type)`.
  - `TEMPLATES: {id, name, description, available: boolean, build(): RuleInput}[]`, covering the nine template names from the spec. The five buildable ones are available; the other four show `available:false` with the label "Available in a later update".
- Create `components/automation/`:
  - `automation-builder.tsx`: ReactFlowProvider, canvas, `Controls`, `MiniMap`, `Background`, a toolbar (Save draft, Test run, Activate/Pause, Versions), and a validation drawer.
  - `node-palette.tsx`: draggable using HTML5 `dataTransfer`, with keyboard "Add" buttons for accessibility.
  - `node-inspector.tsx`: per-type forms, the condition group editor, the variable picker, and the approval toggle.
  - `flow-nodes.tsx`: colour-coded node components with yes/no handles on conditions.
  - `templates-gallery.tsx`
  - `executions-panel.tsx`: filters, a log drawer, and approve/reject/retry with confirmation dialogs.
  - `test-run-dialog.tsx`: a lead picker using `/api/leads?q=`.
- Delete `components/automation/automation-editor.tsx`.
- Modify (rewrite) `components/crm/automation-section.tsx`:
  - Tabs: Overview, Builder, Templates, Executions.
  - Metric cards from `overview.stats` and nothing else.
  - States: loading, empty, error and setup (503 `setupRequired`).
  - Toasts use the existing toast primitive in `components/ui/`.
  - Non-admins get a read-only canvas.
- Test: `tests/integration/automation-canvas.test.ts`

- [ ] **Step 1: Write failing tests:**
  - `toFlow`/`fromFlow` round-trip is lossless.
  - `canConnect` rejects a cycle with the reason "Would create a loop", a second outgoing edge from an action, a duplicate yes branch, and an edge into the trigger.
  - Every available template builds a graph that passes `validateGraph`.
  - The unavailable templates are exactly Meeting Follow-up, Event Outreach, Prospect Reply Notification and Post-event Follow-up.
  - The palette marks every `FUTURE_*` type disabled.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `canvas.ts`, then the components. Import `@xyflow/react/dist/style.css` in the builder component. Load the builder with `dynamic(() => import(...), {ssr:false})` from the section.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** With the dev server already running (do not start a second one), open `/app/automation`. Check light and dark mode, adding, connecting and deleting nodes, rejected invalid links, the mini-map and zoom, and the setup state shown before the migration.
- [ ] **Step 6:** Commit.

### Task 11: Docs, scheduler and full verification

**Files:**
- Modify: `docs/automation-setup.md`, which covers:
  - the migration approval steps
  - `CRON_SECRET`
  - `npm run cron:dispatch -- --automations`
  - a hosted cron example
  - approval semantics
  - what each trigger needs
- Modify: `CLAUDE.md`: an Automation section (layers, engine, idempotency, migration status).
- Modify: `scripts/cron-dispatch.mjs` only if the flags change (they do not need to).

- [ ] **Step 1:** Run `npx tsc --noEmit`. Expected: no errors.
- [ ] **Step 2:** Run `npx next lint --file` on the changed files. Expected: no errors.
- [ ] **Step 3:** Run `npx prisma validate`. Expected: valid.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all pass. Any pre-existing failures are recorded with their output.
- [ ] **Step 5:** Run `npm run build` (the owner requested it), with a `df` check on C: before and after. Expected: build succeeds.
- [ ] **Step 6:** Commit `docs(automation): setup guide and verification`.
- [ ] **Step 7:** Report the files, test and build results, and the migration-approval request (exact command: `npx prisma migrate status`, then `npx prisma migrate deploy` once the owner approves).
