import { beforeEach, describe, expect, it, vi } from "vitest";

import { HIDDEN_EMAIL_TEXT, describeEmailForModel, emailsIn, redactEmails } from "@/lib/ai-chat/email-guard";
import { createCopilotTools, exhibitorProfileHref, type CopilotToolDeps } from "@/lib/ai-chat/tools";
import { buildCopilotSystemPrompt } from "@/lib/ai-chat/system-prompt";
import { DEFAULT_GEMINI_FALLBACK_MODEL, DEFAULT_GEMINI_MODEL, ProviderError, resolveProvider, retryAfterMsFrom, runAgent, toGeminiSchema } from "@/lib/ai-chat/provider";
import type { ProtectEmail } from "@/models/contact-reveal";

/**
 * Prism AI Copilot core: never leak an unrevealed contact email, keep deals
 * to the caller's workspace, and drive both providers' tool loops correctly.
 */

describe("email guard", () => {
    it("redacts full addresses that are not allowed, keeps allowed and masked ones", () => {
        const allowed = new Set(["open@acme.com"]);
        const { text, redacted } = redactEmails(
            "Write to Open@acme.com or indrani@4matrix.com — masked: i******@4matrix.com",
            allowed
        );
        expect(text).toContain("Open@acme.com");
        expect(text).not.toContain("indrani@4matrix.com");
        expect(text).toContain(HIDDEN_EMAIL_TEXT);
        expect(text).toContain("i******@4matrix.com");
        expect(redacted).toBe(1);
    });

    it("describes masked emails as masked and records revealed ones as allowed", () => {
        const allowed = new Set<string>();
        expect(describeEmailForModel({ state: "masked", masked: "i******@x.com", token: "r1.t" }, allowed)).toBe(
            "i******@x.com (masked — not revealed for this workspace)"
        );
        expect(describeEmailForModel({ state: "revealed", email: "A@X.com" }, allowed)).toBe("A@X.com");
        expect(allowed).toEqual(new Set(["a@x.com"]));
        expect(describeEmailForModel(null, allowed)).toBeNull();
    });

    it("finds addresses the user typed", () => {
        expect(emailsIn("cc me at Me@Mine.io please")).toEqual(["me@mine.io"]);
    });
});

const viewer = { workspaceId: "ws_mine", userId: "u1" };
const maskAll: ProtectEmail = (e) => (e ? { state: "masked", masked: `${e[0]}******@${e.split("@")[1]}`, token: "r1.x" } : null);

function deps(overrides: Partial<CopilotToolDeps> = {}): CopilotToolDeps {
    return {
        searchCompanies: vi.fn(async () => []),
        findExhibitors: vi.fn(async () => []),
        loadExhibitorProfile: vi.fn(async () => null),
        events: () => [],
        eventName: () => null,
        people: () => [],
        findDeals: vi.fn(async () => []),
        protector: vi.fn(async () => maskAll),
        ...overrides,
    };
}

describe("copilot tools", () => {
    it("always scopes deals to the caller's workspace, whatever the model sends", async () => {
        const d = deps();
        const tools = createCopilotTools(viewer, d);
        await tools.execute("list_deals", { workspaceId: "ws_other", workspace_id: "ws_other", stage: "discovery", limit: 99 });
        expect(d.findDeals).toHaveBeenCalledWith("ws_mine", "discovery", null, 10);
    });

    it("passes profile contacts to the model masked, and only revealed ones become allowed", async () => {
        const d = deps({
            loadExhibitorProfile: vi.fn(async () => ({
                exhibitor: {
                    id: "ex1", name: "4Matrix", website: "https://4matrix.com", country: "UK", phone: null, industry: "EdTech",
                    description: "Data tools", companyLinkedInUrl: null, stand: "SD20", firstName: null, lastName: null,
                    designation: null, personLinkedInUrl: null, email: null,
                },
                event: { label: "BETT 2027", location: "London", dates: "20 - 22 Jan 2027" },
                company: null,
                contacts: [
                    { fullName: "Indrani", jobTitle: "CEO", country: "UK", personLinkedInUrl: null, email: { state: "masked", masked: "i******@4matrix.com", token: "r1.a" } },
                    { fullName: "Open", jobTitle: "CTO", country: "UK", personLinkedInUrl: null, email: { state: "revealed", email: "open@4matrix.com" } },
                ],
            }) as never),
        });
        const tools = createCopilotTools(viewer, d);
        const result = JSON.stringify(await tools.execute("get_company_profile", { exhibitor_id: "ex1" }));

        expect(d.loadExhibitorProfile).toHaveBeenCalledWith("ex1", viewer);
        expect(result).toContain("i******@4matrix.com (masked");
        expect(result).not.toContain("r1.a"); // reveal tokens never reach the model
        expect(result).toContain("open@4matrix.com");
        expect(tools.allowedEmails).toEqual(new Set(["open@4matrix.com"]));
        expect(tools.links[0]).toEqual({ label: "4Matrix", href: exhibitorProfileHref("ex1", "4Matrix") });
    });

    it("masks people's work emails through the workspace's reveal rules", async () => {
        const person = {
            id: "p1", firstName: "Sam", lastName: "Lee", title: "Head of IT", seniority: "Head", department: "IT",
            company: "Acme", companyDomain: "acme.com", companyHeadcount: "51-200", industry: "Education", country: "United Kingdom",
            location: "London", workEmail: "sam.lee@acme.com", phone: null, linkedinUrl: null, verification: "Verified",
            confidence: 90, platformScore: 50, source: "Apollo", keywords: [], buyingIntent: "High", fetchedAt: "2026-01-01",
        };
        const d = deps({ people: () => [person as never] });
        const tools = createCopilotTools(viewer, d);
        const result = JSON.stringify(await tools.execute("search_people", { title: "head of it", country: "united kingdom" }));
        expect(d.protector).toHaveBeenCalledWith(viewer, ["sam.lee@acme.com"]);
        expect(result).not.toContain("sam.lee@acme.com");
        expect(result).toContain("s******@acme.com");
    });

    it("rejects unknown tools and missing required args without throwing", async () => {
        const tools = createCopilotTools(viewer, deps());
        await expect(tools.execute("drop_tables", {})).resolves.toEqual({ error: "Unknown tool drop_tables" });
        await expect(tools.execute("get_company_profile", {})).resolves.toEqual({ error: "exhibitor_id is required" });
    });
});

describe("system prompt", () => {
    it("states the email and read-only rules and carries the page's company", () => {
        const prompt = buildCopilotSystemPrompt({
            today: "2026-12-05",
            workspaceName: "Acme",
            context: { path: "/app/companies/aresline", exhibitorId: "ex9", companyName: "Aresline" },
        });
        expect(prompt).toMatch(/never guess, complete, reconstruct/);
        expect(prompt).toMatch(/read-only/);
        expect(prompt).toContain('exhibitor_id "ex9"');
    });
});

describe("providers", () => {
    it("prefers Gemini, defaults its model, and needs a model for OpenAI-compatible", () => {
        expect(resolveProvider({ GEMINI_API_KEY: "g", OPENAI_API_KEY: "o", OPENAI_MODEL: "m" })).toEqual({
            kind: "gemini", apiKey: "g", model: DEFAULT_GEMINI_MODEL, fallbackModel: DEFAULT_GEMINI_FALLBACK_MODEL,
        });
        expect(resolveProvider({ GEMINI_API_KEY: "g", GEMINI_FALLBACK_MODEL: "none" })).toMatchObject({ fallbackModel: null });
        expect(resolveProvider({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-3.5-flash-lite" })).toMatchObject({ fallbackModel: null });
        expect(resolveProvider({ OPENAI_API_KEY: "o" })).toBeNull();
        expect(resolveProvider({ OPENAI_API_KEY: "o", OPENAI_MODEL: "m", OPENAI_BASE_URL: "https://x.test/v1/" })).toEqual({
            kind: "openai", apiKey: "o", model: "m", baseUrl: "https://x.test/v1",
        });
        expect(resolveProvider({})).toBeNull();
    });

    it("converts schemas to Gemini's upper-case types", () => {
        expect(toGeminiSchema({ type: "object", properties: { q: { type: "string" }, k: { type: "array", items: { type: "string" } } }, required: ["q"] })).toEqual({
            type: "OBJECT",
            properties: { q: { type: "STRING" }, k: { type: "ARRAY", items: { type: "STRING" } } },
            required: ["q"],
        });
    });

    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

    it("Gemini: runs a tool, echoes the model turn verbatim (thought signature) and the call id", async () => {
        const modelTurn = {
            role: "model",
            parts: [{ functionCall: { id: "call_1", name: "search_events", args: { country: "Germany" } }, thoughtSignature: "SIG123" }],
        };
        const fetchImpl = vi
            .fn()
            .mockResolvedValueOnce(json({ candidates: [{ content: modelTurn }] }))
            .mockResolvedValueOnce(json({ candidates: [{ content: { role: "model", parts: [{ text: "Two shows found." }] } }] }));
        const execute = vi.fn(async () => ({ events: [] }));

        const result = await runAgent({
            provider: { kind: "gemini", apiKey: "KEY", model: "gemini-3.8-flash", fallbackModel: null },
            system: "sys",
            messages: [{ role: "user", content: "Shows in Germany?" }],
            tools: [{ name: "search_events", description: "d", parameters: { type: "object", properties: {} } }],
            execute,
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });

        expect(result).toEqual({ text: "Two shows found.", toolsUsed: ["search_events"] });
        expect(execute).toHaveBeenCalledWith("search_events", { country: "Germany" });
        const [url, init] = fetchImpl.mock.calls[0];
        expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
        expect(init.headers["x-goog-api-key"]).toBe("KEY");
        const second = JSON.parse(fetchImpl.mock.calls[1][1].body);
        expect(second.contents[1]).toEqual(modelTurn);
        expect(second.contents[2].parts[0].functionResponse).toMatchObject({ name: "search_events", id: "call_1" });
        expect(second.systemInstruction.parts[0].text).toBe("sys");
    });

    it("OpenAI-compatible: answers tool_calls with role 'tool' messages", async () => {
        const fetchImpl = vi
            .fn()
            .mockResolvedValueOnce(json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "list_deals", arguments: "{\"limit\":3}" } }] } }] }))
            .mockResolvedValueOnce(json({ choices: [{ message: { role: "assistant", content: "No deals yet." } }] }));
        const execute = vi.fn(async () => ({ deals: [] }));
        const result = await runAgent({
            provider: { kind: "openai", apiKey: "K", model: "m", baseUrl: "https://x.test/v1" },
            system: "sys",
            messages: [{ role: "user", content: "deals?" }],
            tools: [],
            execute,
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(result.text).toBe("No deals yet.");
        expect(execute).toHaveBeenCalledWith("list_deals", { limit: 3 });
        const second = JSON.parse(fetchImpl.mock.calls[1][1].body);
        expect(second.messages.at(-1)).toEqual({ role: "tool", tool_call_id: "t1", content: "{\"deals\":[]}" });
        expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer K");
    });

    it("Gemini: falls back to the default model when the configured one is retired (404)", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const fetchImpl = vi
            .fn()
            .mockResolvedValueOnce(json({ error: { code: 404, message: "no longer available to new users" } }, 404))
            .mockResolvedValueOnce(json({ candidates: [{ content: { role: "model", parts: [{ text: "hi" }] } }] }));
        const result = await runAgent({
            provider: { kind: "gemini", apiKey: "AQ.key", model: "gemini-2.5-flash", fallbackModel: null },
            system: "s",
            messages: [{ role: "user", content: "hi" }],
            tools: [],
            execute: vi.fn(),
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(result.text).toBe("hi");
        expect(fetchImpl.mock.calls[1][0]).toContain(`/models/${DEFAULT_GEMINI_MODEL}:generateContent`);
        expect(fetchImpl.mock.calls[1][1].headers["x-goog-api-key"]).toBe("AQ.key");
    });

    describe("Gemini 429 handling", () => {
        const rateLimited = (retryDelay?: string, headers: Record<string, string> = {}) =>
            new Response(
                JSON.stringify({
                    error: {
                        code: 429,
                        message: "Resource exhausted",
                        details: retryDelay ? [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }] : [],
                    },
                }),
                { status: 429, headers }
            );
        const answer = (text: string) => json({ candidates: [{ content: { role: "model", parts: [{ text }] } }] });
        const run = (fetchImpl: ReturnType<typeof vi.fn>, sleep: (ms: number) => Promise<void>, fallbackModel: string | null = null) =>
            runAgent({
                provider: { kind: "gemini", apiKey: "AQ.k", model: "gemini-3.8-flash", fallbackModel },
                system: "s",
                messages: [{ role: "user", content: "hi" }],
                tools: [],
                execute: vi.fn(),
                fetchImpl: fetchImpl as unknown as typeof fetch,
                sleep,
            });

        beforeEach(() => {
            vi.spyOn(console, "warn").mockImplementation(() => {});
        });

        it("retries after 2s then 4s and succeeds on the same model", async () => {
            const fetchImpl = vi.fn().mockResolvedValueOnce(rateLimited()).mockResolvedValueOnce(rateLimited()).mockResolvedValueOnce(answer("ok"));
            const sleep = vi.fn(async () => {});
            const result = await run(fetchImpl, sleep);
            expect(result.text).toBe("ok");
            expect(sleep.mock.calls).toEqual([[2000], [4000]]);
            expect(fetchImpl.mock.calls.every(([url]) => String(url).includes("/models/gemini-3.8-flash:"))).toBe(true);
        });

        it("waits as long as Retry-After / RetryInfo asks, when that is longer than the backoff", async () => {
            const fetchImpl = vi
                .fn()
                .mockResolvedValueOnce(rateLimited(undefined, { "Retry-After": "3" }))
                .mockResolvedValueOnce(rateLimited("7.5s"))
                .mockResolvedValueOnce(answer("ok"));
            const sleep = vi.fn(async () => {});
            await run(fetchImpl, sleep);
            expect(sleep.mock.calls).toEqual([[3000], [7500]]);
        });

        it("falls back to the lighter model after the retries are spent", async () => {
            const fetchImpl = vi
                .fn()
                .mockResolvedValueOnce(rateLimited())
                .mockResolvedValueOnce(rateLimited())
                .mockResolvedValueOnce(rateLimited())
                .mockResolvedValueOnce(answer("from lite"));
            const sleep = vi.fn(async () => {});
            const result = await run(fetchImpl, sleep, "gemini-3.5-flash-lite");
            expect(result.text).toBe("from lite");
            expect(fetchImpl).toHaveBeenCalledTimes(4);
            expect(fetchImpl.mock.calls[3][0]).toContain("/models/gemini-3.5-flash-lite:generateContent");
        });

        it("does not sleep through a daily quota: switches model at once", async () => {
            const fetchImpl = vi.fn().mockResolvedValueOnce(rateLimited("69859s")).mockResolvedValueOnce(answer("from lite"));
            const sleep = vi.fn(async () => {});
            const result = await run(fetchImpl, sleep, "gemini-3.5-flash-lite");
            expect(result.text).toBe("from lite");
            expect(sleep).not.toHaveBeenCalled();
        });

        it("replays the turn from the user's messages when falling back mid tool loop", async () => {
            const call = { role: "model", parts: [{ functionCall: { id: "c1", name: "search_events", args: {} }, thoughtSignature: "SIG-3.8" }] };
            const fetchImpl = vi
                .fn()
                .mockResolvedValueOnce(json({ candidates: [{ content: call }] }))
                .mockResolvedValueOnce(rateLimited("69859s"))
                .mockResolvedValueOnce(answer("done"));
            const result = await runAgent({
                provider: { kind: "gemini", apiKey: "AQ.k", model: "gemini-3.8-flash", fallbackModel: "gemini-3.5-flash-lite" },
                system: "s",
                messages: [{ role: "user", content: "shows?" }],
                tools: [],
                execute: vi.fn(async () => ({ events: [] })),
                fetchImpl: fetchImpl as unknown as typeof fetch,
                sleep: vi.fn(async () => {}),
            });
            expect(result.text).toBe("done");
            const replay = JSON.parse(fetchImpl.mock.calls[2][1].body);
            expect(fetchImpl.mock.calls[2][0]).toContain("gemini-3.5-flash-lite");
            expect(replay.contents).toEqual([{ role: "user", parts: [{ text: "shows?" }] }]);
            expect(JSON.stringify(replay)).not.toContain("SIG-3.8");
        });

        it("surfaces the 429 when retries and fallback are exhausted", async () => {
            const fetchImpl = vi.fn(async () => rateLimited());
            const error = await run(fetchImpl, vi.fn(async () => {}), "gemini-3.5-flash-lite").catch((e) => e);
            expect(error).toBeInstanceOf(ProviderError);
            expect(error.status).toBe(429);
            expect(error.message).toBe("The AI provider is rate-limiting requests. Try again in a moment.");
            expect(fetchImpl).toHaveBeenCalledTimes(6); // 3 tries × 2 models
        });

        it("says the quota is used up when the provider asks to wait hours", async () => {
            const error = await run(vi.fn(async () => rateLimited("69859s")), vi.fn(async () => {})).catch((e) => e);
            expect(error.message).toMatch(/quota is used up for today/);
        });

        it("parses Retry-After dates and RetryInfo durations", () => {
            const headers = (v: string | null) => ({ get: () => v });
            expect(retryAfterMsFrom(headers("Thu, 01 Jan 2026 00:00:05 GMT"), "", Date.parse("2026-01-01T00:00:00Z"))).toBe(5000);
            expect(retryAfterMsFrom(headers(null), JSON.stringify({ error: { details: [{ retryDelay: "17s" }] } }))).toBe(17000);
            expect(retryAfterMsFrom(headers(null), "not json")).toBeNull();
        });
    });

    describe("OpenAI-compatible 429 handling", () => {
        const run = (fetchImpl: ReturnType<typeof vi.fn>, sleep: (ms: number) => Promise<void>) =>
            runAgent({
                provider: { kind: "openai", apiKey: "K", model: "m", baseUrl: "https://x.test/v1" },
                system: "s",
                messages: [{ role: "user", content: "hi" }],
                tools: [],
                execute: vi.fn(),
                fetchImpl: fetchImpl as unknown as typeof fetch,
                sleep,
            });
        const limited = (headers: Record<string, string> = {}, code = "rate_limit_exceeded") =>
            new Response(JSON.stringify({ error: { message: "Rate limit", code } }), { status: 429, headers });
        const ok = () => json({ choices: [{ message: { role: "assistant", content: "ok" } }] });

        beforeEach(() => {
            vi.spyOn(console, "warn").mockImplementation(() => {});
        });

        it("retries after 2s then 4s, honouring a longer Retry-After", async () => {
            const fetchImpl = vi.fn().mockResolvedValueOnce(limited()).mockResolvedValueOnce(limited({ "Retry-After": "6" })).mockResolvedValueOnce(ok());
            const sleep = vi.fn(async () => {});
            expect((await run(fetchImpl, sleep)).text).toBe("ok");
            expect(sleep.mock.calls).toEqual([[2000], [6000]]);
        });

        it("retries a 503 too, then surfaces the error after two retries", async () => {
            const fetchImpl = vi.fn(async () => new Response("{}", { status: 503 }));
            const error = await run(fetchImpl, vi.fn(async () => {})).catch((e) => e);
            expect(error).toBeInstanceOf(ProviderError);
            expect(error.status).toBe(503);
            expect(fetchImpl).toHaveBeenCalledTimes(3);
        });

        it("does not retry insufficient_quota", async () => {
            const fetchImpl = vi.fn(async () => limited({}, "insufficient_quota"));
            const sleep = vi.fn(async () => {});
            const error = await run(fetchImpl, sleep).catch((e) => e);
            expect(error.status).toBe(429);
            expect(fetchImpl).toHaveBeenCalledTimes(1);
            expect(sleep).not.toHaveBeenCalled();
        });
    });

    it("maps a rejected key to a safe error without echoing the provider body", async () => {
        const fetchImpl = vi.fn(async () => json({ error: { message: "API key not valid. key=SECRET" } }, 400 + 3));
        const error = await runAgent({
            provider: { kind: "gemini", apiKey: "SECRET", model: "m", fallbackModel: null },
            system: "s",
            messages: [{ role: "user", content: "hi" }],
            tools: [],
            execute: vi.fn(),
            fetchImpl: fetchImpl as unknown as typeof fetch,
        }).catch((e) => e);
        expect(error).toBeInstanceOf(ProviderError);
        expect(error.message).toBe("The AI provider rejected the API key.");
        expect(error.message).not.toContain("SECRET");
    });
});
