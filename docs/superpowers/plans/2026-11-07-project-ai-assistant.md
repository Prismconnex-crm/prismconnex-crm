# PrismConnex project AI assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build one read-only assistant that answers from the signed-in user's authorized CRM workspace and allowlisted PrismConnex source files using a model running on the same machine.

**Architecture:** Keep the existing app-wide conversation provider and NDJSON stream. Replace the hosted Anthropic route path with a loopback-only Ollama-compatible client; retrieve bounded, tenant-scoped CRM evidence and allowlisted project-file excerpts on the server; send only those excerpts to the local model; return answer text with verified evidence references. If no local model is available, preserve deterministic CRM search and show a clear setup message for questions requiring generation.

**Tech Stack:** Next.js 14 App Router, TypeScript, Prisma/PostgreSQL, existing React assistant provider and stream reader, Node `fetch` and filesystem APIs, Ollama-compatible local chat API.

**Spec:** `docs/superpowers/specs/2026-11-07-project-ai-assistant-design.md`

## Global Constraints

- All model inference and retrieval stay on the machine running the CRM; hosted AI, embedding, and telemetry services receive no assistant data.
- CRM retrieval uses the authenticated user's resolved workspace and the same read permissions as existing APIs.
- Project retrieval is limited to repository documentation and application source files; secrets, environment files, user data, generated files, databases, Git internals, and dependencies are excluded.
- The assistant is read-only and never creates, edits, deletes, emails, or enrolls CRM records.
- Do not install a model runtime or download model weights as part of implementation; the user has not authorized that large-file setup.
- Do not alter the existing user change in `components/crm/integrations-section.tsx`.
- Do not add or run tests unless the user asks for tests or verification.

## Review Focus

- A request that names multiple entity types must retrieve each relevant source and cite only returned evidence.
- Missing, malformed, slow, or non-loopback model configuration must fail closed with a useful message and no hosted fallback.
- A project-file query must never traverse into excluded paths or follow a symlink outside the repository root.
- A user-provided entity/filter must never widen the resolved workspace or authorize arbitrary SQL or filesystem paths.
- Empty or weak retrieval must produce an explicit abstention instead of a plausible invented answer.

---

## File Structure

- `lib/assistant/types.ts` — assistant sources, evidence records, model request, and stream event types.
- `lib/assistant/local-model.ts` — loopback endpoint validation and Ollama-compatible chat request/response handling.
- `lib/assistant/project-source.ts` — allowlisted file discovery, bounded text extraction, chunking, and source references.
- `lib/assistant/crm-source.ts` — fixed Prisma-backed read queries for workspace CRM entities and shared discovery sources.
- `lib/assistant/evidence.ts` — rank and deduplicate bounded evidence from selected sources; validate citation IDs.
- `lib/assistant/answer.ts` — select sources, call local model with only retrieved evidence, and emit verified answer/citation events.
- `lib/assistant/stream.ts` — integrate evidence-backed answers and explicit unavailable/abstention behavior into existing NDJSON streaming.
- `lib/assistant/route.ts` — remove hosted Anthropic use from assistant routing and route source selection through the local model.
- `app/api/assistant/chat/route.ts` — resolve workspace context server-side and pass it to source retrieval.
- `components/assistant/types.ts` — conversation message evidence fields.
- `components/assistant/stream-reader.ts` and `components/assistant/conversation-reducer.ts` — consume evidence and configuration events.
- `components/assistant/assistant-message.tsx` — render answer citations as links to CRM pages or project source locations.
- `components/assistant/assistant-panel.tsx` — simplify entity-specific copy for a global assistant surface.
- `components/app-shell/assistant-launcher.tsx` — global assistant open/close surface using the existing provider.
- `components/app-shell/app-shell.tsx` — mount the launcher once for app-wide access.
- `components/crm/people-section.tsx` — remove the duplicate inline chat surface while preserving its non-chat search behavior.
- `docs/ENV.md` — document `LOCAL_LLM_URL` and `LOCAL_LLM_MODEL`, local runtime prerequisites, and the no-hosted-data policy.

## Interfaces

```ts
export type AssistantSource =
  | 'companies' | 'events' | 'people' | 'leads' | 'deals'
  | 'contacts' | 'tasks' | 'sequences' | 'project';

export type AssistantEvidence = {
  id: string;
  source: AssistantSource;
  title: string;
  excerpt: string;
  href?: string;
  filePath?: string;
  lineStart?: number;
  lineEnd?: number;
};

export const MAX_EVIDENCE_ITEMS = 12;
export const MAX_EVIDENCE_PER_SOURCE = 5;
export const MAX_EVIDENCE_EXCERPT_CHARS = 1600;

export async function answerLocally(input: {
  message: string;
  workspaceId: string;
  role: string;
  userId: string;
}): Promise<{ text: string; evidence: AssistantEvidence[] }>;
```

`workspaceId`, `role`, and `userId` are obtained from `resolveTenant()` on the server and are never accepted from request JSON. The local model may propose source kinds and search terms, but every data query is a fixed, validated Prisma/filesystem operation.

## Implementation Tasks

### Task 1: Define the local-only assistant contract

**Files:** `lib/assistant/types.ts`, `components/assistant/types.ts`

- [ ] Add `AssistantSource`, `AssistantEvidence`, and stream events for cited answers and local-model configuration failures.
- [ ] Extend conversation messages to preserve evidence references across the current session mirror.
- [ ] Keep the existing conversation reducer exhaustive for every new event type.

### Task 2: Add the local model client

**Files:** Create `lib/assistant/local-model.ts`; modify `lib/assistant/route.ts`.

- [ ] Add `localModelConfig()` reading `LOCAL_LLM_URL` (default `http://127.0.0.1:11434`) and required `LOCAL_LLM_MODEL`.
- [ ] Reject non-loopback hostnames, unsupported protocols, credentials in the URL, and missing model names. No remote endpoint override is supported.
- [ ] Implement `chatLocalModel(input)` using `POST /api/chat` with `stream: false`, JSON output mode, a bounded timeout, and a bounded response size.
- [ ] Return typed configuration/unavailable errors; do not import or call the Anthropic SDK from any assistant runtime path.

### Task 3: Retrieve project source safely

**Files:** Create `lib/assistant/project-source.ts`.

- [ ] Implement `searchProjectSource(query, repoRoot)` over only `docs/**`, root README files, and application source under `app/`, `components/`, `lib/`, `models/`, `repositories/`, and `services/`.
- [ ] Permit text source extensions only; skip `.env*`, `.git`, `node_modules`, generated output, databases, oversized files, and binary content.
- [ ] Resolve real paths and reject any file outside the repository root, including symlink escapes.
- [ ] Return bounded excerpts with stable repository-relative path and line ranges.

### Task 4: Retrieve authorized CRM evidence

**Files:** Create `lib/assistant/crm-source.ts`; modify `app/api/assistant/chat/route.ts`.

- [ ] Replace `requireSessionUser()`-only routing with `resolveTenant()` so source queries have server-resolved workspace and role.
- [ ] Implement fixed read-only query functions for workspace leads, deals, contacts, companies, tasks, sequences, and events; reuse existing company/event/people discovery adapters for shared sources.
- [ ] Apply `workspaceId` to every workspace query and preserve the existing read-role check; use bounded result counts and exclude sensitive fields the answer does not need.
- [ ] Accept only validated source kinds and short search terms; never accept model-provided SQL, Prisma filters, workspace IDs, or filesystem paths.

### Task 5: Ground and stream answers

**Files:** Create `lib/assistant/evidence.ts`, `lib/assistant/answer.ts`; modify `lib/assistant/stream.ts`, `app/api/assistant/chat/route.ts`.

- [ ] Implement `answerLocally(input)` to ask the loopback model for validated source kinds and short search terms, retrieve at most `MAX_EVIDENCE_PER_SOURCE` excerpts per source and `MAX_EVIDENCE_ITEMS` total, and request an answer using only that evidence. Cap every excerpt at `MAX_EVIDENCE_EXCERPT_CHARS`.
- [ ] Require answer citations to contain evidence IDs; drop unknown IDs and return an abstention when no usable evidence remains.
- [ ] Support multi-source questions while keeping every result tied to its source and workspace.
- [ ] Keep streaming in the existing NDJSON contract and send explicit events for ambiguity, no evidence, missing local model, timeout, and malformed model output.
- [ ] If local inference is unavailable, allow the existing deterministic page search to work and do not use Anthropic or another hosted fallback.

### Task 6: Make the assistant available throughout the CRM

**Files:** Create `components/app-shell/assistant-launcher.tsx`; modify `components/app-shell/app-shell.tsx`, `components/assistant/assistant-panel.tsx`, `components/assistant/assistant-message.tsx`, `components/assistant/stream-reader.ts`, `components/assistant/conversation-reducer.ts`.

- [ ] Mount one assistant launcher inside the existing app shell and use the existing conversation provider rather than creating another state store.
- [ ] Show the conversation in a responsive panel reachable from CRM sections without navigating to a specific entity page. Remove the duplicate chat panel from the People section while keeping its page search.
- [ ] Render evidence references with safe links: CRM records use internal routes; source files use repository-relative path and line labels.
- [ ] Render local-model setup errors and abstentions as normal assistant messages with actionable next steps.

### Task 7: Document local setup and data boundaries

**Files:** Modify `docs/ENV.md`.

- [ ] Document `LOCAL_LLM_URL`, `LOCAL_LLM_MODEL`, loopback-only behavior, the local Ollama-compatible prerequisite, and how the assistant behaves when no model is installed.
- [ ] State that assistant questions, CRM excerpts, and project sources are never sent to hosted AI or telemetry services.
- [ ] Do not install Ollama or download model weights as part of this task.

## Execution Notes

- The local model runtime is absent on this machine. Implementation can provide the integration and deterministic fallback, but open-ended generated answers require the owner to install/start a local model and configure `LOCAL_LLM_MODEL`.
- No tests are added or run unless the user explicitly asks for testing or verification.
