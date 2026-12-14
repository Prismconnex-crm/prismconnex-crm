# PrismConnex project AI assistant

## Intent

Give a signed-in PrismConnex user one assistant they can ask questions about both their CRM workspace and the PrismConnex project itself. The current assistant already preserves one conversation across CRM navigation, but its search adapters cover only shared company discovery, events, and people. It has no grounded retrieval over deals, tasks, leads, sequences, or project files. All model inference must use a local model service; no user data or source excerpts may be sent to a hosted AI provider.

## Goals

- Provide one assistant surface throughout the CRM, with a conversation that survives page changes.
- Answer natural-language questions by retrieving relevant workspace records, shared discovery data, and allowlisted project documentation/source files.
- Support questions that combine sources, such as finding a deal and explaining the related lead or company, when the data supports that link.
- Ground factual statements in retrieved evidence. Show links for CRM records and file paths/line references for project sources.
- Ask a follow-up when the requested entity or meaning is ambiguous. State clearly when the available data does not support an answer.
- Keep the assistant read-only. It must not create, edit, delete, email, or enroll records.
- Keep CRM queries scoped to the signed-in user's resolved workspace and the same read permissions as existing APIs; the assistant grants no additional record access. Shared discovery datasets remain explicitly shared.

## Non-goals

- Changing CRM records or taking actions on a user's behalf.
- Searching arbitrary paths on the host, `.env` files, credentials, dependency folders, build output, database files, or Git internals.
- Guaranteeing a perfect answer to every possible question. The assistant should show its evidence and abstain when retrieval is weak.
- Replacing page-specific search tools or existing CRM navigation.

## User experience

- Add one clearly named assistant entry point available across CRM sections. Keep the existing conversation and page handoff behavior where it helps the user; remove duplicate chat surfaces while preserving ordinary page search.
- The user can ask about CRM records, project docs/code, or a combination in ordinary language.
- Answers include concise reasoning and evidence links. CRM evidence opens the relevant record/page; project evidence opens a file location with line numbers where possible.
- Ambiguous or unsupported requests receive a short clarifying question or a clear statement that the assistant could not verify the answer.
- Network/provider failures and missing configuration are shown as actionable messages, never as fabricated answers or a blank response.

## Data and privacy rules

- The server resolves the authenticated user and workspace for every CRM retrieval. No model prompt or client-provided filter may widen that scope.
- Only the current workspace's authorized records may be supplied as evidence. Shared discovery data is a separate, documented source.
- Project retrieval uses an explicit allowlist of repository documentation and application source files. Secrets, environment files, user data, generated files, databases, Git internals, and dependencies are excluded.
- User questions, CRM records, and source excerpts stay on the machine running the CRM and local model. No hosted AI provider, telemetry service, or external indexing service receives them.
- The local inference endpoint is configurable and defaults to Ollama on loopback. The app accepts loopback endpoints only.
- No local model runtime or model is currently installed. Installing a runtime or downloading a model is outside this implementation until the owner explicitly asks; without one, the UI must explain the prerequisite and may offer deterministic CRM search only.

## Constraints and implementation direction

- Next.js 14, TypeScript, Prisma/PostgreSQL, and the existing streaming assistant UI/API remain the base.
- Reuse the existing conversation provider, streaming format, and entity adapters where they fit; do not create a second chat system.
- Existing company/event/person discovery remains separate from workspace CRM records. New adapters/retrievers must declare their scope and apply it server-side.
- Add a provider interface backed by a local Ollama-compatible API for natural-language orchestration and grounded answer generation. Missing runtime/model must produce a clear configuration state and must not silently fall back to a hosted provider.
- Keep project retrieval deterministic and bounded: allowlisted files, size limits, stable references, and no execution of retrieved code.
- The local model host is the CRM server host. A remotely deployed CRM therefore requires its local model service to be installed beside that deployment.

## Acceptance criteria

1. A user can open the same assistant from different CRM sections and retain one conversation.
2. Questions over deals, leads, contacts, tasks, sequences, events, companies, or people search only the appropriate sources and respect workspace boundaries.
3. Questions about project documentation/source return source-backed answers with file references; excluded files are never indexed or sent to the model.
4. Combined questions may cite evidence from multiple allowed sources without mixing workspaces or inventing joins.
5. Unsupported, ambiguous, unavailable, and unconfigured cases are explicit and actionable.
6. The assistant makes no data-changing requests or side effects.
7. Automated checks verify that assistant code makes no requests to hosted AI, embedding, or telemetry services.

## Decisions for the owner

- Answer privacy: all inference and retrieval must stay local; sending CRM data or project-source excerpts to hosted AI is prohibited.
- The project-source allowlist is repository documentation and application source; sensitive and generated paths are excluded.
- The local runtime is not present yet. Model installation and model downloads remain a separate, explicitly authorized setup step.

## Builder calls

- The existing assistant stream and entity routing are the starting point; its hosted Anthropic path must be replaced or disabled.
- Read-only behavior is the initial safety boundary; action-taking can be a separately approved feature.
- Evidence links are required for factual answers so users can inspect the underlying data.
