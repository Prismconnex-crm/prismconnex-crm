import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getSessionPayload } from "@/lib/auth/session";
import { clientIp } from "@/lib/auth/otp-guard";
import { ProviderError, resolveProvider, runAgent } from "@/lib/ai-chat/provider";
import { publicKnowledge } from "@/lib/ai-chat/public-knowledge";
import {
    GUEST_SIGN_IN_MESSAGE,
    GuestInputError,
    SIGN_IN_HREF,
    boundGuestHistory,
    buildGuestSystemPrompt,
    consumeGuestRateLimit,
    guestRateLimitMessage,
    guestReplyLinks,
    isProtectedDataRequest,
    resolveGuestLimits,
    sanitizeGuestReply,
} from "@/lib/ai-chat/guest";
import type { CopilotReply } from "@/lib/ai-chat/types";

export const dynamic = "force-dynamic";

/**
 * Prism AI Copilot — public (guest) endpoint.
 *
 * GET  → { mode, configured, viewer }: which Copilot this browser gets, decided
 *        from the verified pcx_session cookie only. `viewer` is an opaque hash
 *        the widget uses to drop a stored private thread that belongs to
 *        someone else (or to nobody, after sign-out).
 * POST { messages } → { reply, links, tools: [] }: website-assistant answers
 *        from public website content only.
 *
 * Isolation: this module never imports the CRM tools, Prisma or the tenant
 * resolver, and runs the model with no tools and no private context — even a
 * signed-in caller gets only public answers here (their CRM Copilot is
 * /api/ai-chat, which requires the verified session). Nothing the client sends
 * (mode, role, workspace, "signed in") is read. Message text is never logged.
 */

const NO_STORE = { "Cache-Control": "no-store, private" };
const GUEST_COOKIE = "pcx_copilot_guest";
const GUEST_COOKIE_MAX_AGE = 60 * 60 * 24;

const MessageSchema = z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(4000),
});
// Only `messages` is read; any other field (mode, workspaceId, …) is ignored by construction.
const GuestChatSchema = z.object({ messages: z.array(MessageSchema).min(1).max(40) });

function guestError(message: string, status: number, code: string, retryAfterSeconds?: number) {
    const headers: Record<string, string> = { ...NO_STORE };
    if (retryAfterSeconds) headers["Retry-After"] = String(retryAfterSeconds);
    return NextResponse.json({ error: { message, details: { code, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } } }, { status, headers });
}

/** Opaque per-user value; reveals nothing about the account. */
function viewerKey(sub: string): string {
    return createHash("sha256").update(`pcx-copilot-viewer:${sub}`).digest("hex").slice(0, 24);
}

async function verifiedViewer(): Promise<string | null> {
    try {
        const payload = await getSessionPayload();
        return typeof payload?.sub === "string" && payload.sub ? payload.sub : null;
    } catch {
        return null;
    }
}

/** Same-origin browser requests only; requests without an Origin (curl, servers) still face the rate limits. */
function crossOrigin(request: Request): boolean {
    const origin = request.headers.get("origin");
    if (!origin) return false;
    try {
        return new URL(origin).host !== new URL(request.url).host;
    } catch {
        return true;
    }
}

function readGuestId(request: Request): string | null {
    const raw = request.headers.get("cookie") ?? "";
    const match = new RegExp(`(?:^|;\\s*)${GUEST_COOKIE}=([0-9a-f-]{36})(?:;|$)`, "i").exec(raw);
    return match?.[1] ?? null;
}

export async function GET() {
    const sub = await verifiedViewer();
    const limits = resolveGuestLimits();
    const configured = !!resolveProvider() && (sub ? true : limits.enabled);
    return NextResponse.json(
        sub ? { mode: "authenticated", configured, viewer: viewerKey(sub) } : { mode: "guest", configured, viewer: null },
        { headers: NO_STORE }
    );
}

export async function POST(request: Request) {
    const limits = resolveGuestLimits();
    if (!limits.enabled) return guestError("The website assistant is turned off.", 503, "GUEST_DISABLED");
    if (crossOrigin(request)) return guestError("Cross-site requests are not allowed.", 403, "CROSS_ORIGIN");

    const body = await request.json().catch(() => null);
    const parsed = GuestChatSchema.safeParse(body);
    if (!parsed.success) return guestError("Please send a question of up to 4,000 characters.", 400, "INVALID_REQUEST");

    let messages;
    try {
        messages = boundGuestHistory(parsed.data.messages, limits);
    } catch (error) {
        if (error instanceof GuestInputError) return guestError(error.message, 400, "INVALID_REQUEST");
        throw error;
    }

    const existingGuestId = readGuestId(request);
    const guestId = existingGuestId ?? randomUUID();
    const decision = consumeGuestRateLimit(clientIp(request.headers), guestId, limits);
    if (!decision.allowed) return guestError(guestRateLimitMessage(decision), 429, "GUEST_RATE_LIMITED", decision.retryAfterSeconds);

    const respond = (reply: CopilotReply) => {
        const response = NextResponse.json(reply, { headers: NO_STORE });
        if (!existingGuestId) {
            response.cookies.set(GUEST_COOKIE, guestId, {
                httpOnly: true,
                sameSite: "lax",
                secure: process.env.NODE_ENV === "production",
                path: "/api/ai-chat",
                maxAge: GUEST_COOKIE_MAX_AGE,
            });
        }
        return response;
    };

    const question = messages[messages.length - 1].content;
    // Obvious requests for private data get the sign-in answer without a model call.
    if (isProtectedDataRequest(question)) {
        return respond({ reply: GUEST_SIGN_IN_MESSAGE, links: [{ label: "Sign in", href: SIGN_IN_HREF }], tools: [] });
    }

    const provider = resolveProvider();
    if (!provider) return guestError("The website assistant isn't available right now.", 503, "AI_NOT_CONFIGURED");

    let result;
    try {
        result = await runAgent({
            provider,
            system: buildGuestSystemPrompt({ today: new Date().toISOString().slice(0, 10), knowledge: publicKnowledge() }),
            messages,
            tools: [],
            // No tools exist on this path; anything that asks for one gets nothing.
            execute: async () => ({ error: "No tools are available." }),
            maxSteps: 1,
            generation: { maxOutputTokens: limits.maxOutputTokens, thinkingLevel: "low" },
        });
    } catch (error) {
        if (error instanceof ProviderError) {
            // Status only: the provider body is not logged here and never returned.
            console.error("[ai-chat:guest] provider error", error.status);
            return error.status === 429
                ? guestError("The website assistant is busy right now. Please try again in a few minutes.", 503, "AI_BUSY", 60)
                : guestError("The website assistant couldn't answer just now. Please try again later.", 502, "AI_PROVIDER_ERROR");
        }
        console.error("[ai-chat:guest] unexpected error", error instanceof Error ? error.name : typeof error);
        return guestError("Something went wrong. Please try again.", 500, "INTERNAL");
    }

    const { text, redacted } = sanitizeGuestReply(result.text || "I couldn't find that on the Prismconnex website.");
    if (redacted) console.warn(`[ai-chat:guest] redacted ${redacted} contact detail(s) from a reply`);
    return respond({ reply: text, links: guestReplyLinks(text), tools: [] });
}
