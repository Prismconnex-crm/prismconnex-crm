import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** POST /api/ai-chat end to end with a stubbed model. */

vi.mock("@/lib/auth/require-session", () => ({ requireSessionUser: vi.fn(async () => ({ userId: "u1", email: "a@b.c" })) }));
vi.mock("@/lib/auth/tenant", () => ({ resolveTenant: vi.fn(async () => ({ userId: "u1", email: "a@b.c", workspaceId: "ws_1", role: "ADMIN" })) }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { workspace: { findUnique: vi.fn(async () => ({ name: "Acme" })) } } }));

import { POST, GET } from "@/app/api/ai-chat/route";
import { resetAssistantRateLimiter } from "@/lib/assistant/rate-limit";

const geminiText = (text: string) =>
    new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] } }] }), { status: 200 });

const post = (body: unknown) => POST(new Request("http://x/api/ai-chat", { method: "POST", body: JSON.stringify(body) }));

describe("/api/ai-chat", () => {
    beforeEach(() => {
        resetAssistantRateLimiter();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("answers 503 AI_NOT_CONFIGURED without a key", async () => {
        vi.stubEnv("GEMINI_API_KEY", "");
        vi.stubEnv("OPENAI_API_KEY", "");
        const res = await post({ messages: [{ role: "user", content: "hi" }] });
        expect(res.status).toBe(503);
        expect((await res.json()).error.details.code).toBe("AI_NOT_CONFIGURED");
        expect(await (await GET()).json()).toEqual({ configured: false, provider: null });
    });

    it("redacts an email the model guessed, but keeps one the user typed", async () => {
        vi.stubEnv("GEMINI_API_KEY", "k");
        vi.stubGlobal("fetch", vi.fn(async () => geminiText("Try indrani@4matrix.com, or reply to me@mine.io.")));
        const res = await post({ messages: [{ role: "user", content: "Email for 4Matrix? I'm me@mine.io" }] });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.reply).not.toContain("indrani@4matrix.com");
        expect(body.reply).toContain("me@mine.io");
        expect(body.reply).toContain("[email hidden");
    });

    it("rejects a conversation that does not end with the user", async () => {
        vi.stubEnv("GEMINI_API_KEY", "k");
        const res = await post({ messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }] });
        expect(res.status).toBe(400);
    });

    it("rate-limits a burst from one user", async () => {
        vi.stubEnv("GEMINI_API_KEY", "k");
        vi.stubGlobal("fetch", vi.fn(async () => geminiText("ok")));
        const statuses: number[] = [];
        for (let i = 0; i < 22; i++) statuses.push((await post({ messages: [{ role: "user", content: `q${i}` }] })).status);
        expect(statuses).toContain(429);
    });

    it("turns a provider failure into a 502 with a safe message", async () => {
        vi.stubEnv("GEMINI_API_KEY", "k");
        vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
        const res = await post({ messages: [{ role: "user", content: "hi" }] });
        expect(res.status).toBe(502);
        expect((await res.json()).error.message).toBe("The AI provider returned an error (500).");
    });
});
