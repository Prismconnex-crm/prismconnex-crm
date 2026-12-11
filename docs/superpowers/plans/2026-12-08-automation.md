# Automation Implementation Plan

> Execute inline using superpowers:executing-plans, with a final independent review.

**Goal:** Deliver the approved first three automation templates with saved rules and real history.
**Architecture:** Validated DTOs and pure matching/preview functions; tenant-scoped SQL repository; service/worker; authenticated routes; client form.
**Stack:** Existing Next.js, TypeScript, Zod, Prisma raw SQL, PostgreSQL and Vitest.
**Spec:** docs/superpowers/specs/2026-12-08-automation-design.md

## Constraints
No hosted migration without approval. No installs/builds. Preserve existing work and notification behavior. No live test messages. No new email actions.

## Review focus
Cross-workspace writes, repeated or concurrent dispatch, paused/deleted rules with queued runs, changed owners/dates, and missing tables must not cause duplicate alerts or break lead saves.

## Tasks
- [x] Write failing model/service tests: validation, terminal statuses, preview, missing schema fallback, scoped CRUD/RBAC, and duplicate/skipped/failed execution.
- [x] Add models/automation.ts and lib/automation/rules.ts; verify pure behavior.
- [x] Add AutomationRule/AutomationRun migration, schema models and repositories/automation.repository.ts. Parameterized SQL permits staged deployment without generated-client changes. Verify tenant filters/claims.
- [x] Implement services/automation.service.ts, routes under app/api/automations, and protected dispatch; wire lead alerts and cron option. Verify retry, preferences and legacy fallback.
- [x] Replace components/crm/automation-section.tsx with overview, templates, editor/preview, searchable rules, history and explicit loading/error/setup states.
- [x] Run focused automation/lead/notification regressions, lint and TypeScript. Independent review and fix material findings. Document deployment.
- [ ] Apply the hosted database migration only after explicit approval, then verify real persistence and worker execution. No live rules or notifications created during development.

## Verification ledger

- Pure rule tests: missing module RED, implementation GREEN (5 tests).
- Service tests: missing module RED, implementation GREEN (8 initial tests).
- Final review by independent reviewer: four material findings, all fixed with reproducing failing tests followed by passing regressions. Transient failures no longer bypass rules; insert transaction locks membership and rechecks preferences; stale skipped reminders can requeue; edits/toggles use optimistic revisions.
- Final focused suite: 69/69 tests across 10 files. TypeScript no-emit, changed-file ESLint and Prisma schema validation passed. No dependencies installed, generated client, production build, database writes, commit or push.
- SQL execution against the hosted database remains unverified until migration approval. The previously diagnosed AuditLog schema repair is separate and was not applied.
- Browser verified the updated page, database setup message, and all three template cards on localhost:3000/app/automation. The existing server serves this checkout; no replacement server or worker was started. Corrected the selected-tab hover contrast found during visual inspection.
