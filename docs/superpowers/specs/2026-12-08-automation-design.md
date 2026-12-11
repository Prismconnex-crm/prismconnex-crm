# Automation first version

The user approved the recommended first version: new lead alerts, owner assignment alerts, and due follow-up reminders. Replace the static mockup with real workspace rules, templates, draft/active/paused states, editing/deletion, sample previews, overview counts, and run history.

## Approach

Use the existing Next.js services, PostgreSQL, notification bell and protected cron dispatch. A form with three templates fits this initial scope; a visual workflow graph and external automation service add unnecessary complexity. Sequence Studio continues owning email sequences. No email sending or automatic lead reassignment is introduced.

One rule per workspace/trigger prevents overlapping notifications. Administrators manage rules; all workspace members can view rules and history. Conditions optionally filter lead status/source. Active rules replace the existing corresponding lead alert; paused rules suppress that alert, while drafts/deleted rules leave existing alerts intact. No configured rule preserves current behavior. Notification preferences continue to apply. Rule actions create in-app notifications only.

Lead services enqueue durable runs for creation/assignment. A protected server worker processes pending runs and scans due follow-ups. Unique event keys, leases and bounded retries protect against duplicate worker execution. Follow-ups skip converted/lost/unassigned leads and notify once per due date and owner. Stale pending runs are skipped when the owner, conditions, date, or rule changes. Delete preserves history and deduplication.

Database deployment is separate: create only AutomationRule and AutomationRun with workspace foreign keys, indexes and RLS. Do not apply the hosted migration without approval. Before migration the page shows a clear setup message and existing lead notifications continue. The previously diagnosed AuditLog mismatch remains a separate prerequisite for successful lead creation; this feature must not silently change that table.

No dependency installation, production build, database reset, credential output, automatic commit or push. Tests use mocks, plus lint/type checks. Scheduler must run independently of an open browser; the UI must not claim it is active without evidence.
