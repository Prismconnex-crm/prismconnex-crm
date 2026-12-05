/**
 * Wire types for masked contact emails (see services/contact-reveal.service.ts).
 *
 * A third-party contact email never leaves the server as plain text until the
 * workspace has unlocked it. Until then the client receives only a masked form
 * and an opaque token that the server alone can turn back into the address.
 */

/** Lifetime free reveals per free-tier workspace. */
export const FREE_REVEAL_LIMIT = 10;

export type ProtectedEmail =
    | { state: "revealed"; email: string }
    /** `token` is null when the viewer has no workspace and so cannot reveal. */
    | { state: "masked"; masked: string; token: string | null };

/** Turns a raw email into its wire form for the current viewer. */
export type ProtectEmail = (email: string | null | undefined) => ProtectedEmail | null;

export type RevealQuotaDTO = {
    plan: string;
    /** True on any paid plan: every email is shown unmasked, no counter. */
    unlimited: boolean;
    freeLimit: number;
    freeUsed: number;
    freeRemaining: number;
};

export type RevealResponseDTO = { email: string; quota: RevealQuotaDTO; charged: boolean };

/** `error.details.code` on the 402 answered once the free reveals are spent. */
export const REVEAL_LIMIT_CODE = "REVEAL_LIMIT_REACHED";

/** Plans that bypass the free limit. STARTER (€0) is the free tier. */
export function isPaidPlan(plan: string | null | undefined): boolean {
    return !!plan && plan !== "STARTER";
}
