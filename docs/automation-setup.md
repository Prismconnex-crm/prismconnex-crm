# Automation setup and use

Automation supports three workspace rules: new lead alerts, lead assignment alerts, and due lead follow-up reminders. Rules send in-app notifications through the existing bell/popup system. They do not send email, change lead ownership, or start Sequence Studio campaigns.

## Deployment

1. Review `prisma/migrations/20261208120000_automation_rules/migration.sql`. It creates AutomationRule and AutomationRun, indexes, constraints and RLS. It does not modify existing lead, audit, sequence or notification records. Obtain administrator approval before applying it to the hosted database. Do not run a broad migration deployment against the existing drifted database without reviewing other pending migrations.
2. Apply the reviewed migration through the project's controlled migration process and record its migration status. Runtime access uses parameterized SQL, so this change does not need Prisma client generation before use. `prisma/schema.prisma` includes the models for future generation.
3. Confirm the existing Lead and AuditLog schema matches the application. The previously diagnosed missing AuditLog entity/entityId/createdAt columns are a separate repair; the Automation migration does not repair them. Lead events are queued only after the lead's audit entry succeeds.
4. Restart the app if needed. Open `/app/automation`. Before the tables exist, the page shows a setup message rather than fake active rules. Existing lead notifications continue through their original path.
5. Configure `CRON_SECRET` on the server and the same value in the scheduler environment. Keep it private. The local dispatch script loads `.env`; if the app overrides this value in `.env.local`, the scheduler environment must use the matching value. Set `DISPATCH_BASE_URL` to the running app if it is not `http://localhost:3000`.
6. With the app running, start only the automation worker:

   ```powershell
   npm run cron:dispatch -- --automations-only
   ```

   Use `--once` for one tick. The process checks every minute without overlapping its own ticks. It must remain running for local reminders. For hosted deployments, schedule an authenticated `POST /api/automations/dispatch` every minute with `Authorization: Bearer <CRON_SECRET>`. Do not place this secret in client code. Enabling a rule in the UI does not start a scheduler. This development change does not install or start a background service.

The existing combined script also accepts `--automations` to add automation to Sequence Studio dispatch. Use `--automations-only` when you do not intend to process sequences. No worker was started during implementation.

## Using the tab

- Workspace administrators can choose a template, name it, optionally filter by lead status/source, preview a sample, and save it as draft, active or paused. Other members have read-only access.
- Only one rule per trigger is allowed. Use Edit to change it. Draft rules leave default creation/assignment alerts intact; active rules replace them and paused rules suppress them. Deleting restores the default alert behavior and keeps run history.
- Follow-up rules include overdue leads and exclude converted, lost and unassigned leads. The owner receives one reminder per follow-up timestamp. Changing the owner or follow-up timestamp creates a distinct eligible event. Existing task/meeting reminders remain separate.
- The preview uses a sample assigned lead and overdue date. It tests conditions only, sends nothing, ignores enabled/paused state, and does not create a run. Real execution also checks recipient membership and notification preferences.
- Run history shows the latest 100 runs and attempt counts. Summary counters cover all history. Success means the in-app notification was saved (or already existed), not that the user saw it. Notification popups use the existing 90-second setting.

## Execution and limits

Lead create/owner-change events are persisted for active matching rules. The worker selects up to 100 due reminders and processes up to 25 runs each tick. A unique workspace/event key and the notification event key prevent duplicate delivery. Workers claim runs atomically with a five-minute lease and retry failures up to three attempts, waiting at least a minute between failed attempts. Run history keeps sanitized failure messages; database details and credentials are not exposed.

Before sending, the worker rechecks the rule version, workspace-scoped lead, current owner, follow-up date, conditions and recipient preferences. Edits, pauses or deletion skip runs from an older version; already executing actions may finish. Rules are soft-deleted and recreation reuses their identity to preserve deduplication. Notifications cleared from the bell do not return on retry.

Missing Automation tables preserve the existing lead alert without blocking a lead save. Other lookup/enqueue failures suppress the fallback and log a sanitized warning, so a paused rule or in-app-only action cannot be bypassed. A lead event lost before its run is persisted is not backfilled. Due follow-ups are scanned from current lead data. No browser polling is used to execute automations, and no external mail provider is required.

Concurrent edits and toggles require the rule revision originally viewed and return a conflict instead of overwriting another administrator's changes. A reminder skipped because the rule or lead changed can be queued again when it qualifies. Reminders skipped for notification preferences or removed membership remain skipped for that due date/owner; changing the follow-up date creates a new event. Delivered reminders are never requeued. Membership and preferences are checked in the notification insert transaction, with row locks to protect concurrent removal/changes.
