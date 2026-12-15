# Sequence Studio Implementation Plan

> Use superpowers:executing-plans to implement this plan in this session.

**Goal:** Save and run workspace email follow-up sequences through connected Gmail/Outlook mailboxes.
**Architecture:** Validated pure workflow module, tenant-scoped PostgreSQL repository, service and cron dispatcher, thin API routes, React studio.
**Tech Stack:** Existing Next.js, TypeScript, Prisma raw parameterized SQL, Zod, Vitest.
**Spec:** ../specs/2026-12-05-sequence-studio-design.md

## Constraints
Preserve uncommitted changes. No installs, production migrations, build, credential exposure, live outreach, commits or pushes. Keep existing mail UI/services compatible. Database schema additions must be additive.

## Review focus
Cross-workspace recipient IDs and mailbox ownership; concurrent duplicate dispatch; stale/ambiguous send attempts; reply-check outages; timezone and missing personalization fields.

## Tasks
- [x] Add failing domain tests, then models/sequence.ts and lib/sequences/workflow.ts for validation, rendering, deduplication and send windows.
- [x] Add additive migration/schema and repositories/sequence.repository.ts for drafts, CRM recipient snapshots, suppression, atomic claims and attempt finalization. Use raw SQL so existing generated client remains usable until deployment.
- [x] Add services/sequence.service.ts and services/sequence-dispatch.service.ts, with tenant/owner authorization, sender validation, immutable launched content, and conservative retry behavior. Add focused service/dispatcher tests before implementation.
- [x] Add provider-wide incoming-message lookup for reply detection through existing authenticated mail services; test exact sender/date filtering and no mailbox mutation.
- [x] Add authenticated /api/sequences and detail/action routes plus CRON_SECRET-protected dispatch route. Add route authorization tests.
- [x] Preserve the old designer and replace the default Sequence Studio with a responsive saved workflow, real CRM selection, preview/activity/settings, and explicit controls.
- [x] Run focused tests, lint, typecheck and independent review. Document migration/scheduler activation and verification limits.

## Ledger
User's instruction to continue the previously recommended implementation supplies authorization; no repeated design approval requested. Work in the existing workspace so the user's uncommitted mail improvements remain present. Database changes will not be applied to a hosted database without approval.

Independent review found timestamp-without-zone parsing, recoverable Gmail error states, mutable launched previews, terminal-recipient completion, concurrent finalization and blocked-recipient fairness issues. Addressed all six; timestamp, Gmail retry, snapshot preview and fair scanning regressions were seen failing before fixes. Idle dispatcher ticks reconcile terminal sequences. One eligible reservation per tick scans up to 20 blocked candidates and defers a whole sequence's due recipients together. Launch uses one bulk recipient insert.

The configured database is remote; no local PostgreSQL installation/listener was found. CRON_SECRET is not configured and SEQUENCES_ENABLED is false. The migration remains unapplied. Browser confirmed the new tabs and clear migration-required state. Database persistence/concurrency and live provider sending still require authorized deployment verification. No credentials, emails, commits or pushes were produced. The previous designer is retained in components/crm/sequence-email-designer.tsx.

Final verification: 87 tests passed across 12 focused Sequence Studio/Gmail/Outlook/new-mail files; TypeScript noEmit passed; targeted Next lint passed; Prisma schema validation passed; git diff --check clean and no conflict markers in feature files. Production build/client generation not run under AGENTS.md constraints. Remote migration and scheduler activation are pending user approval/setup, not completed work.
