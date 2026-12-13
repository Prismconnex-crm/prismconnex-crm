import type { CopilotMessage, ToolDefinition, ToolExecutor, ToolSchema } from "./types";

/**
 * Model providers for the Prism AI Copilot, over plain fetch (no SDK, so no new
 * dependency). Configure ONE of:
 *
 *   GEMINI_API_KEY   (+ optional GEMINI_MODEL, default gemini-3.8-flash;
 *                    GEMINI_FALLBACK_MODEL, default gemini-3.5-flash-lite,
 *                    "none" to disable — used when the main model is
 *                    rate-limited or overloaded)
 *   OPENAI_API_KEY + OPENAI_MODEL (+ optional OPENAI_BASE_URL) — any
 *                    OpenAI-compatible /chat/completions endpoint
 *
 * Keys are read server-side only and never sent to the browser.
 */

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
export const DEFAULT_GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite";
/** Waits before retry 1 and 2 of a 429/503. */
export const RETRY_BACKOFF_MS = [2000, 4000];
/**
 * Longest wait worth spending inside one chat request. Gemini's free tier
 * reports a daily quota as a retry delay of hours; there it is better to move
 * to the fallback model (quota is per model) than to sleep.
 */
export const MAX_RETRY_WAIT_MS = 10_000;
const TRANSIENT_STATUSES = new Set([429, 503]);
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MAX_TOOL_RESULT_CHARS = 12_000;

export type ProviderConfig =
    | { kind: "gemini"; apiKey: string; model: string; fallbackModel: string | null }
    | { kind: "openai"; apiKey: string; model: string; baseUrl: string };

export function resolveProvider(env: Record<string, string | undefined> = process.env): ProviderConfig | null {
    const gemini = env.GEMINI_API_KEY?.trim();
    if (gemini) {
        const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
        const fallback = env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_GEMINI_FALLBACK_MODEL;
        return { kind: "gemini", apiKey: gemini, model, fallbackModel: fallback.toLowerCase() === "none" || fallback === model ? null : fallback };
    }
    const openai = env.OPENAI_API_KEY?.trim();
    const model = env.OPENAI_MODEL?.trim();
    if (openai && model) {
        const baseUrl = (env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
        return { kind: "openai", apiKey: openai, model, baseUrl };
    }
    return null;
}

/** A provider failure. `message` is safe to show; the raw body is only logged. */
export class ProviderError extends Error {
    constructor(
        message: string,
        public status: number,
        public detail?: string,
        /** How long the provider asked us to wait (Retry-After header or Gemini RetryInfo). */
        public retryAfterMs: number | null = null
    ) {
        super(message);
        this.name = "ProviderError";
    }
}

export type AgentInput = {
    provider: ProviderConfig;
    system: string;
    messages: CopilotMessage[];
    tools: ToolDefinition[];
    execute: ToolExecutor;
    fetchImpl?: typeof fetch;
    /** Model round-trips allowed, tool calls included. */
    maxSteps?: number;
    /** Injectable for tests, so retry backoff doesn't really sleep. */
    sleep?: (ms: number) => Promise<void>;
    /**
     * Optional output limits (the guest Copilot sets them; the signed-in
     * Copilot does not, so its requests are unchanged). On Gemini 3+ thinking
     * tokens count toward maxOutputTokens, so a cap goes with a low thinking level.
     */
    generation?: { maxOutputTokens?: number; thinkingLevel?: "low" | "medium" | "high" };
};

/** Gemini 3 and later take thinkingConfig.thinkingLevel; 2.x models reject it. */
export function supportsThinkingLevel(model: string): boolean {
    return /^gemini-(?:[3-9]|\d{2,})(?:[.-]|$)/i.test(model.trim());
}

/** generationConfig for one Gemini request, or undefined when nothing is limited. */
export function geminiGenerationConfig(model: string, generation: AgentInput["generation"]): Record<string, unknown> | undefined {
    if (!generation) return undefined;
    const config: Record<string, unknown> = {};
    if (generation.maxOutputTokens) config.maxOutputTokens = generation.maxOutputTokens;
    if (generation.thinkingLevel && supportsThinkingLevel(model)) config.thinkingConfig = { thinkingLevel: generation.thinkingLevel };
    return Object.keys(config).length ? config : undefined;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Parses "17s" / "1.5s" (protobuf Duration JSON). */
function durationMs(value: unknown): number | null {
    const m = typeof value === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(value.trim()) : null;
    return m ? Math.round(Number(m[1]) * 1000) : null;
}

/** Retry-After header (seconds or HTTP date), else Gemini's RetryInfo.retryDelay in the error body. */
export function retryAfterMsFrom(headers: Pick<Headers, "get">, bodyText: string, now = Date.now()): number | null {
    const header = headers.get("retry-after")?.trim();
    if (header) {
        if (/^\d+(?:\.\d+)?$/.test(header)) return Math.round(Number(header) * 1000);
        const at = Date.parse(header);
        if (!Number.isNaN(at)) return Math.max(0, at - now);
    }
    try {
        const details = JSON.parse(bodyText)?.error?.details;
        if (Array.isArray(details)) {
            for (const d of details) {
                const ms = durationMs(d?.retryDelay);
                if (ms !== null) return ms;
            }
        }
    } catch {
        // Not JSON — no hint.
    }
    return null;
}

export type AgentResult = { text: string; toolsUsed: string[] };

function toolResultText(result: unknown): string {
    const json = JSON.stringify(result ?? null);
    return json.length > MAX_TOOL_RESULT_CHARS ? `${json.slice(0, MAX_TOOL_RESULT_CHARS)}…(truncated)` : json;
}

async function runTool(execute: ToolExecutor, name: string, args: unknown): Promise<unknown> {
    try {
        return await execute(name, args && typeof args === "object" ? (args as Record<string, unknown>) : {});
    } catch (error) {
        console.error(`[ai-chat] tool ${name} failed:`, error);
        return { error: "This lookup failed. Tell the user the data could not be loaded." };
    }
}

/** A safe, user-facing message for a provider HTTP error. */
function providerErrorMessage(status: number, retryAfterMs: number | null): string {
    if (status === 401 || status === 403) return "The AI provider rejected the API key.";
    if (status === 429) {
        return retryAfterMs !== null && retryAfterMs > 60 * 60_000
            ? "The AI provider's quota is used up for today. Try again later, or upgrade the API plan."
            : "The AI provider is rate-limiting requests. Try again in a moment.";
    }
    if (status === 503) return "The AI model is overloaded right now. Try again in a moment.";
    if (status === 404) return "The configured AI model isn't available. Check GEMINI_MODEL / OPENAI_MODEL.";
    return `The AI provider returned an error (${status}).`;
}

async function postJson(fetchImpl: typeof fetch, url: string, headers: Record<string, string>, body: unknown) {
    const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
        const retryAfterMs = res.status === 429 || res.status === 503 ? retryAfterMsFrom(res.headers, text) : null;
        const message = providerErrorMessage(res.status, retryAfterMs);
        throw new ProviderError(message, res.status, text.slice(0, 500), retryAfterMs);
    }
    try {
        return JSON.parse(text);
    } catch {
        throw new ProviderError("The AI provider sent an unreadable response.", 502, text.slice(0, 200));
    }
}

/**
 * POST with retries for transient failures (429 rate limit, 503 overloaded):
 * waits 2s then 4s — or longer if the provider asks — up to two retries. A
 * requested wait over MAX_RETRY_WAIT_MS (a daily quota) is not slept through;
 * the error goes straight to the caller, which may switch models.
 */
async function postWithRetry(
    fetchImpl: typeof fetch,
    url: string,
    headers: Record<string, string>,
    body: unknown,
    sleep: (ms: number) => Promise<void>
) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await postJson(fetchImpl, url, headers, body);
        } catch (error) {
            if (!(error instanceof ProviderError) || !TRANSIENT_STATUSES.has(error.status) || attempt >= RETRY_BACKOFF_MS.length) throw error;
            // OpenAI-style "insufficient_quota" is a billing state, not a burst: retrying can't help.
            if (error.detail?.includes("insufficient_quota")) throw error;
            const wait = Math.max(RETRY_BACKOFF_MS[attempt], error.retryAfterMs ?? 0);
            if (wait > MAX_RETRY_WAIT_MS) throw error;
            console.warn(`[ai-chat] provider ${error.status}; retry ${attempt + 1}/${RETRY_BACKOFF_MS.length} in ${wait}ms`);
            await sleep(wait);
        }
    }
}

// ── Gemini ──────────────────────────────────────────────────────────────────

/** Gemini's REST schema uses upper-case type names (OBJECT, STRING, …). */
export function toGeminiSchema(schema: ToolSchema): Record<string, unknown> {
    const out: Record<string, unknown> = { type: schema.type.toUpperCase() };
    if (schema.description) out.description = schema.description;
    if (schema.enum) out.enum = schema.enum;
    if (schema.required?.length) out.required = schema.required;
    if (schema.items) out.items = toGeminiSchema(schema.items);
    if (schema.properties) {
        out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
    }
    return out;
}

type GeminiPart = { text?: string; functionCall?: { id?: string; name: string; args?: unknown }; thought?: boolean; [k: string]: unknown };
type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };

async function runGemini(input: AgentInput & { provider: Extract<ProviderConfig, { kind: "gemini" }> }): Promise<AgentResult> {
    const fetchImpl = input.fetchImpl ?? fetch;
    const urlFor = (model: string) => `${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`;
    const sleep = input.sleep ?? realSleep;
    let model = input.provider.model;
    const initialContents = (): GeminiContent[] =>
        input.messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
        }));
    let contents = initialContents();
    let triedDefault = false;
    let triedFallback = false;

    /** The model to switch to after `error`, or null to give up. Each switch happens at most once. */
    const nextModel = (error: unknown): string | null => {
        if (!(error instanceof ProviderError)) return null;
        // Google retires models for new keys with a 404 ("no longer available
        // to new users"): use the default rather than break over a stale GEMINI_MODEL.
        if (error.status === 404 && !triedDefault && model !== DEFAULT_GEMINI_MODEL) {
            triedDefault = true;
            return DEFAULT_GEMINI_MODEL;
        }
        // Still rate-limited/overloaded after retries: free-tier quota is per
        // model, so a lighter model usually still answers.
        const fallback = input.provider.fallbackModel;
        if (TRANSIENT_STATUSES.has(error.status) && fallback && !triedFallback && model !== fallback) {
            triedFallback = true;
            return fallback;
        }
        return null;
    };
    // No tools (the guest Copilot) → no tools field: an empty declaration list is not a valid request.
    const tools = input.tools.length
        ? [{ functionDeclarations: input.tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.parameters) })) }]
        : undefined;
    const toolsUsed: string[] = [];

    for (let step = 0; step < (input.maxSteps ?? 6); ) {
        // Works with both AI Studio key formats (legacy "AIza…" and "AQ.…"):
        // both authenticate with the x-goog-api-key header.
        const generationConfig = geminiGenerationConfig(model, input.generation);
        const body = {
            systemInstruction: { parts: [{ text: input.system }] },
            contents,
            ...(tools ? { tools } : {}),
            ...(generationConfig ? { generationConfig } : {}),
        };
        let data;
        try {
            data = await postWithRetry(fetchImpl, urlFor(model), { "x-goog-api-key": input.provider.apiKey }, body, sleep);
        } catch (error) {
            const next = nextModel(error);
            if (!next) throw error;
            console.warn(`[ai-chat] Gemini model "${model}" failed (${(error as ProviderError).status}); switching to "${next}".`);
            model = next;
            // Thought signatures belong to the model that wrote them, so a turn
            // that already has tool calls is replayed from the user's messages.
            if (contents.length > input.messages.length) contents = initialContents();
            continue;
        }
        step++;
        const content: GeminiContent | undefined = data?.candidates?.[0]?.content;
        if (!content?.parts?.length) {
            const reason = data?.promptFeedback?.blockReason ?? data?.candidates?.[0]?.finishReason;
            throw new ProviderError(reason ? `The AI provider declined to answer (${reason}).` : "The AI provider returned an empty answer.", 502);
        }
        // Sent back verbatim: Gemini 3 validates the thought signatures it put
        // on functionCall parts, and every part must return in the same order.
        contents.push({ role: "model", parts: content.parts });

        const calls = content.parts.filter((p) => p.functionCall);
        if (!calls.length) {
            const text = content.parts.filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("").trim();
            return { text, toolsUsed };
        }

        const responses: GeminiPart[] = [];
        for (const part of calls) {
            const call = part.functionCall!;
            toolsUsed.push(call.name);
            const result = await runTool(input.execute, call.name, call.args);
            // One response per call, matching name and (when given) id.
            responses.push({
                functionResponse: { name: call.name, ...(call.id ? { id: call.id } : {}), response: { result: toolResultText(result) } },
            });
        }
        contents.push({ role: "user", parts: responses });
    }
    throw new ProviderError("The assistant needed too many steps. Try a more specific question.", 504);
}

// ── OpenAI-compatible ───────────────────────────────────────────────────────

type OpenAIMessage =
    | { role: "system" | "user"; content: string }
    | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
    | { role: "tool"; tool_call_id: string; content: string };

async function runOpenAI(input: AgentInput & { provider: Extract<ProviderConfig, { kind: "openai" }> }): Promise<AgentResult> {
    const fetchImpl = input.fetchImpl ?? fetch;
    const messages: OpenAIMessage[] = [
        { role: "system", content: input.system },
        ...input.messages.map((m) => ({ role: m.role, content: m.content }) as OpenAIMessage),
    ];
    const tools = input.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
    const toolsUsed: string[] = [];

    const sleep = input.sleep ?? realSleep;

    for (let step = 0; step < (input.maxSteps ?? 6); step++) {
        // Same transient-failure policy as Gemini (429/503: 2s, 4s or the
        // provider's Retry-After). No model fallback: OPENAI_MODEL is explicit.
        const data = await postWithRetry(
            fetchImpl,
            `${input.provider.baseUrl}/chat/completions`,
            { Authorization: `Bearer ${input.provider.apiKey}` },
            {
                model: input.provider.model,
                messages,
                ...(tools.length ? { tools } : {}),
                ...(input.generation?.maxOutputTokens ? { max_tokens: input.generation.maxOutputTokens } : {}),
            },
            sleep
        );
        const message = data?.choices?.[0]?.message;
        if (!message) throw new ProviderError("The AI provider returned an empty answer.", 502);
        messages.push({ role: "assistant", content: message.content ?? null, ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}) });

        if (!message.tool_calls?.length) return { text: String(message.content ?? "").trim(), toolsUsed };

        for (const call of message.tool_calls as { id: string; function: { name: string; arguments: string } }[]) {
            toolsUsed.push(call.function.name);
            let args: unknown = {};
            try {
                args = JSON.parse(call.function.arguments || "{}");
            } catch {
                args = {};
            }
            const result = await runTool(input.execute, call.function.name, args);
            messages.push({ role: "tool", tool_call_id: call.id, content: toolResultText(result) });
        }
    }
    throw new ProviderError("The assistant needed too many steps. Try a more specific question.", 504);
}

export function runAgent(input: AgentInput): Promise<AgentResult> {
    return input.provider.kind === "gemini"
        ? runGemini(input as AgentInput & { provider: Extract<ProviderConfig, { kind: "gemini" }> })
        : runOpenAI(input as AgentInput & { provider: Extract<ProviderConfig, { kind: "openai" }> });
}
