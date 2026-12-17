import { z } from "zod";

import { requireSessionUser } from "@/lib/auth/require-session";
import { resolveTenant } from "@/lib/auth/tenant";
import { ApiError, UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { consumeRateLimit } from "@/lib/assistant/rate-limit";
import { emailsIn, redactEmails } from "@/lib/ai-chat/email-guard";
import { ProviderError, resolveProvider, runAgent } from "@/lib/ai-chat/provider";
import { buildCopilotSystemPrompt } from "@/lib/ai-chat/system-prompt";
import { createCopilotTools, defaultCopilotToolDeps } from "@/lib/ai-chat/tools";
import type { CopilotReply } from "@/lib/ai-chat/types";

export const dynamic = "force-dynamic";

/**
 * Prism AI Copilot.
 *
 * GET  → { configured, provider } so the widget can show a setup notice.
 * POST { messages, context? } → { reply, links, tools }
 *
 * Scoped to the caller's workspace via resolveTenant(); the model gets
 * read-only tools (lib/ai-chat/tools.ts) and never a key, an id it can use to
 * reach another workspace, or an unrevealed contact email. The reply is
 * filtered once more so no full email address leaves unless this workspace
 * may see it.
 */

const NO_STORE = { "Cache-Control": "no-store, private" };

const MessageSchema = z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(4000),
});

const ChatSchema = z.object({
    // The last 20 turns are enough context and bound the cost of a request.
    messages: z.array(MessageSchema).min(1).max(40).transform((list) => list.slice(-20)),
    context: z
        .object({
            path: z.string().max(300).nullish(),
            exhibitorId: z.string().max(100).nullish(),
            companyName: z.string().max(200).nullish(),
        })
        .nullish(),
});

class NotConfiguredError extends ApiError {
    constructor() {
        super("The AI Copilot isn't configured. Set GEMINI_API_KEY (or OPENAI_API_KEY and OPENAI_MODEL) on the server.", 503, {
            code: "AI_NOT_CONFIGURED",
        });
        this.name = "NotConfiguredError";
    }
}

async function workspaceName(workspaceId: string): Promise<string | null> {
    try {
        const { prisma } = await import("@/lib/db/prisma");
        return (await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }))?.name ?? null;
    } catch {
        return null;
    }
}

export async function GET() {
    try {
        await requireSessionUser();
        const provider = resolveProvider();
        return jsonOk({ configured: !!provider, provider: provider?.kind ?? null }, 200, NO_STORE);
    } catch (error) {
        return jsonError(error);
    }
}

export async function POST(request: Request) {
    try {
        await requireSessionUser();
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();

        const limit = consumeRateLimit(`ai-chat:${tenant.userId}`);
        if (!limit.allowed) {
            throw new ApiError("You're sending messages too quickly. Try again in a moment.", 429, {
                retryAfterSeconds: limit.retryAfterSeconds,
            });
        }

        const { messages, context } = validateBody(ChatSchema, await request.json().catch(() => null));
        if (messages[messages.length - 1].role !== "user") {
            throw new ApiError("The last message must be from the user.", 400);
        }

        const provider = resolveProvider();
        if (!provider) throw new NotConfiguredError();

        const viewer = { workspaceId: tenant.workspaceId, userId: tenant.userId };
        const tools = createCopilotTools(viewer, defaultCopilotToolDeps);
        const system = buildCopilotSystemPrompt({
            today: new Date().toISOString().slice(0, 10),
            workspaceName: await workspaceName(tenant.workspaceId),
            context: {
                path: context?.path ?? null,
                exhibitorId: context?.exhibitorId ?? null,
                companyName: context?.companyName ?? null,
            },
        });

        let result;
        try {
            result = await runAgent({ provider, system, messages, tools: tools.definitions, execute: tools.execute });
        } catch (error) {
            if (error instanceof ProviderError) {
                console.error("[ai-chat] provider error:", error.status, error.detail ?? "");
                throw new ApiError(error.message, error.status === 429 ? 429 : 502, { code: "AI_PROVIDER_ERROR" });
            }
            throw error;
        }

        // Allowed: addresses a tool showed as revealed, and ones the user typed.
        const allowed = new Set(tools.allowedEmails);
        for (const m of messages) if (m.role === "user") for (const e of emailsIn(m.content)) allowed.add(e);
        const { text, redacted } = redactEmails(result.text || "I couldn't find an answer to that.", allowed);
        if (redacted) console.warn(`[ai-chat] redacted ${redacted} unrevealed email address(es) from a reply`);

        const body: CopilotReply = { reply: text, links: tools.links, tools: Array.from(new Set(result.toolsUsed)) };
        return jsonOk(body, 200, NO_STORE);
    } catch (error) {
        return jsonError(error);
    }
}
