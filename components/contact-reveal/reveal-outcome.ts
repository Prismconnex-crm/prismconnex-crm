import { REVEAL_LIMIT_CODE, type RevealQuotaDTO } from "@/models/contact-reveal";

/**
 * Pure interpretation of a POST /api/contact-reveal answer, kept out of the
 * React provider so it can be node-tested (the repo has no jsdom).
 */
export type RevealOutcome =
    | { kind: "revealed"; email: string; quota: RevealQuotaDTO }
    | { kind: "paywall"; quota: RevealQuotaDTO | null }
    | { kind: "error"; message: string };

type Body = {
    email?: unknown;
    quota?: RevealQuotaDTO;
    error?: { message?: string; details?: { code?: string; quota?: RevealQuotaDTO } };
} | null;

export function interpretRevealResponse(status: number, body: Body): RevealOutcome {
    if (status >= 200 && status < 300 && typeof body?.email === "string" && body.quota) {
        return { kind: "revealed", email: body.email, quota: body.quota };
    }
    if (status === 402 || body?.error?.details?.code === REVEAL_LIMIT_CODE) {
        return { kind: "paywall", quota: body?.error?.details?.quota ?? null };
    }
    return { kind: "error", message: body?.error?.message ?? "Couldn't reveal this email. Please try again." };
}

/** Whether a click should skip the request and go straight to the paywall. */
export function shouldShowPaywall(quota: RevealQuotaDTO | null): boolean {
    return !!quota && !quota.unlimited && quota.freeRemaining <= 0;
}

/**
 * The quota from GET /api/contact-reveal, or null when it could not be read.
 * A null quota never blocks a reveal: the server decides on POST.
 */
export function interpretQuotaResponse(status: number, body: { quota?: RevealQuotaDTO | null } | null): RevealQuotaDTO | null {
    return status >= 200 && status < 300 && body?.quota ? body.quota : null;
}

export function quotaLabel(quota: RevealQuotaDTO): string {
    return `${quota.freeRemaining}/${quota.freeLimit} free reveals left`;
}
