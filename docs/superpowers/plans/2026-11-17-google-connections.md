# Google Connections Implementation Plan

**Goal:** Connect Gmail and Google Calendar from Integrations, without inbox/send features.
**Architecture:** Separate Gmail routes/service and focused UI card reuse existing Google token utilities and integration repository. Calendar keeps its existing flow.
**Tech stack:** Next.js, TypeScript, Prisma, Vitest.
**Spec:** ../specs/2026-11-17-google-connections-design.md

## Constraints and review focus
No dependencies, migrations, builds, credential output, or unrelated edits. Protect tenant boundaries; reject expired/tampered/cross-session state; verify granted scope and provider API before saving; keep credentials server-side; keep Gmail disconnect separate from Calendar.

## Tasks
- [x] Add failing tests for Gmail state validation, authorization scope, and service verification/storage isolation.
- [x] Implement Gmail OAuth helpers, service, status/connect/callback/check/disconnect routes.
- [x] Add a Gmail connection card and callback feedback to the existing email provider grid. Surface Google Calendar's missing-configuration state in its card.
- [x] Document Google credentials, APIs, callbacks and disconnect semantics.
- [x] Run focused Gmail and calendar regression tests, typecheck/lint, and inspect the served page. Report live-consent limitations accurately.

Validation: 76 tests across six integration suites pass. TypeScript no-emit check and focused ESLint pass. Independent review found refresh-token retention and shared Google revocation issues; both fixed with regression tests. Browser showed the new Gmail card, but status remained pending and the final reload timed out. No live Google consent was completed: effective GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET remain missing. No builds, migrations, installations or commits performed.
