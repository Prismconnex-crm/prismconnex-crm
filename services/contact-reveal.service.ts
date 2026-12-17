import { ApiError, BadRequestError } from "@/lib/http/errors";
import { maskEmail } from "@/lib/contact-reveal/mask";
import { emailHash, openEmail, sealEmail } from "@/lib/contact-reveal/token";
import { ContactRevealRepository } from "@/repositories/contact-reveal.repository";
import { BillingService } from "@/services/billing.service";
import {
    FREE_REVEAL_LIMIT,
    REVEAL_LIMIT_CODE,
    isPaidPlan,
    type ProtectEmail,
    type RevealQuotaDTO,
    type RevealResponseDTO,
} from "@/models/contact-reveal";

/**
 * Masked contact emails with a free reveal allowance and a paywall.
 *
 * Every API route that returns a THIRD-PARTY contact email (exhibitor
 * directory contacts, imported company contacts, Prospeo/ContactOut people)
 * passes it through `protector()` before responding, so the plain address is
 * absent from the HTML and the network response until the workspace has paid
 * for it. The rules all live here, server-side:
 *
 *  - Paid plan (anything but STARTER): every email is returned unmasked.
 *  - Free plan: an email is unmasked only if this workspace has unlocked it;
 *    `reveal()` unlocks one, spending one of FREE_REVEAL_LIMIT lifetime free
 *    reveals, and refuses with 402 once they are gone.
 *  - No workspace (demo/mock sessions): masked, with no token to reveal with.
 *
 * Workspace-level, like the rest of billing: a teammate's reveal is shared.
 */

type Tenant = { workspaceId: string; userId: string | null } | null;

export class RevealLimitReachedError extends ApiError {
    constructor(quota: RevealQuotaDTO) {
        super(
            `You've used all ${quota.freeLimit} free email reveals. Upgrade to a paid plan to unlock unlimited reveals.`,
            402,
            { code: REVEAL_LIMIT_CODE, quota }
        );
        this.name = "RevealLimitReachedError";
    }
}

function quotaFrom(plan: string, freeUsed: number): RevealQuotaDTO {
    const unlimited = isPaidPlan(plan);
    const used = Math.min(Math.max(freeUsed, 0), FREE_REVEAL_LIMIT);
    return {
        plan,
        unlimited,
        freeLimit: FREE_REVEAL_LIMIT,
        freeUsed: used,
        freeRemaining: FREE_REVEAL_LIMIT - used,
    };
}

export class ContactRevealService {
    static async getQuota(workspaceId: string): Promise<RevealQuotaDTO> {
        const credit = await BillingService.ensureCredit(workspaceId);
        return quotaFrom(credit.plan, await ContactRevealRepository.freeRevealsUsed(workspaceId));
    }

    /**
     * Returns a function that turns an email into its wire form for this viewer.
     * Pass every email the response will contain so unlock status is one query.
     *
     * Fails CLOSED: if the plan or unlock lookup errors (e.g. the migration is
     * not applied yet), emails stay masked and the rest of the page still loads.
     */
    static async protector(tenant: Tenant, emails: Array<string | null | undefined>): Promise<ProtectEmail> {
        const present = emails.filter((e): e is string => !!e && !!e.trim());
        let paid = false;
        let unlocked = new Set<string>();

        if (tenant && present.length) {
            try {
                const credit = await BillingService.ensureCredit(tenant.workspaceId);
                paid = isPaidPlan(credit.plan);
                if (!paid) {
                    unlocked = await ContactRevealRepository.findUnlockedHashes(
                        tenant.workspaceId,
                        Array.from(new Set(present.map(emailHash)))
                    );
                }
            } catch (error) {
                console.warn("[contact-reveal] unlock lookup failed; emails stay masked:", error);
                paid = false;
                unlocked = new Set();
            }
        }

        return (email) => {
            if (!email || !email.trim()) return null;
            const value = email.trim();
            if (paid || unlocked.has(emailHash(value))) return { state: "revealed", email: value };
            return { state: "masked", masked: maskEmail(value), token: tenant ? sealEmail(value, tenant.workspaceId) : null };
        };
    }

    /**
     * Unlocks the email sealed in `token` for this workspace.
     * Already-unlocked addresses and paid plans are never charged.
     */
    static async reveal(tenant: NonNullable<Tenant>, token: string): Promise<RevealResponseDTO> {
        const email = openEmail(token, tenant.workspaceId);
        if (!email) throw new BadRequestError("This email can't be revealed. Reload the page and try again.");

        const credit = await BillingService.ensureCredit(tenant.workspaceId);
        const hash = emailHash(email);

        if (isPaidPlan(credit.plan)) {
            await ContactRevealRepository.recordUnlock(tenant.workspaceId, tenant.userId, hash);
            return { email, charged: false, quota: await this.getQuota(tenant.workspaceId) };
        }

        const outcome = await ContactRevealRepository.spendFreeReveal({
            workspaceId: tenant.workspaceId,
            userId: tenant.userId,
            emailHash: hash,
            limit: FREE_REVEAL_LIMIT,
        });
        const quota = await this.getQuota(tenant.workspaceId);
        if (outcome === "limit-reached") throw new RevealLimitReachedError(quota);
        return { email, charged: outcome === "unlocked", quota };
    }
}
