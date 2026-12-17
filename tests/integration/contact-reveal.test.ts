import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { maskEmail } from "@/lib/contact-reveal/mask";
import { emailHash, openEmail, resetRevealKeysForTests, sealEmail } from "@/lib/contact-reveal/token";
import { interpretQuotaResponse, interpretRevealResponse, quotaLabel, shouldShowPaywall } from "@/components/contact-reveal/reveal-outcome";
import { FREE_REVEAL_LIMIT, type RevealQuotaDTO } from "@/models/contact-reveal";
import { BillingService } from "@/services/billing.service";
import { ContactRevealRepository } from "@/repositories/contact-reveal.repository";
import { ContactRevealService, RevealLimitReachedError } from "@/services/contact-reveal.service";

/**
 * Masked contact emails: the paywall is only as strong as the guarantee that
 * the plain address never reaches a browser that has not paid for it, and that
 * the free allowance is counted on the server.
 */

vi.mock("@/services/billing.service", () => ({
    BillingService: { ensureCredit: vi.fn() },
}));
vi.mock("@/repositories/contact-reveal.repository", () => ({
    ContactRevealRepository: {
        findUnlockedHashes: vi.fn(),
        freeRevealsUsed: vi.fn(),
        spendFreeReveal: vi.fn(),
        recordUnlock: vi.fn(),
    },
}));


const WS = "ws_1";
const tenant = { workspaceId: WS, userId: "user_1" };
const credit = (plan: string) => ({ workspaceId: WS, plan }) as never;

describe("maskEmail", () => {
    it("keeps the first letter and the domain, with a fixed-length mask", () => {
        expect(maskEmail("indrani@4matrix.com")).toBe("i******@4matrix.com");
        expect(maskEmail("ian@4matrix.com")).toBe("i******@4matrix.com"); // length not leaked
        expect(maskEmail("  Indrani@4Matrix.com ")).toBe("I******@4Matrix.com");
    });
    it("reveals nothing for something that is not an address", () => {
        expect(maskEmail("not-an-email")).toBe("******");
    });
});

describe("reveal tokens", () => {
    beforeEach(() => resetRevealKeysForTests());

    it("round-trips within the workspace and does not contain the address", () => {
        const token = sealEmail("Indrani@4matrix.com", WS);
        expect(token).not.toMatch(/indrani|4matrix/i);
        expect(openEmail(token, WS)).toBe("indrani@4matrix.com");
    });

    it("is deterministic per workspace, so one reveal updates every copy on a page", () => {
        expect(sealEmail("a@b.com", WS)).toBe(sealEmail(" A@B.com", WS));
        expect(sealEmail("a@b.com", WS)).not.toBe(sealEmail("a@b.com", "ws_2"));
        expect(sealEmail("a@b.com", WS)).not.toBe(sealEmail("c@b.com", WS));
    });

    it("refuses a token from another workspace, a tampered token, or garbage", () => {
        const token = sealEmail("a@b.com", WS);
        expect(openEmail(token, "ws_2")).toBeNull();
        const flipped = token.slice(0, -2) + (token.endsWith("A") ? "B" : "A") + token.slice(-1);
        expect(openEmail(flipped, WS)).toBeNull();
        expect(openEmail("r1.", WS)).toBeNull();
        expect(openEmail("hello", WS)).toBeNull();
        expect(openEmail(emailHash("a@b.com"), WS)).toBeNull();
    });

    it("cannot be opened under a different AUTH_SECRET", () => {
        const token = sealEmail("a@b.com", WS);
        vi.stubEnv("AUTH_SECRET", "another-secret");
        resetRevealKeysForTests();
        expect(openEmail(token, WS)).toBeNull();
        vi.unstubAllEnvs();
        resetRevealKeysForTests();
    });
});

describe("ContactRevealService.protector", () => {
    afterEach(() => vi.clearAllMocks());

    it("masks emails a free workspace has not unlocked and shows the ones it has", async () => {
        vi.mocked(BillingService.ensureCredit).mockResolvedValue(credit("STARTER"));
        vi.mocked(ContactRevealRepository.findUnlockedHashes).mockResolvedValue(new Set([emailHash("open@x.com")]));

        const protect = await ContactRevealService.protector(tenant, ["open@x.com", "hidden@x.com"]);
        expect(protect("open@x.com")).toEqual({ state: "revealed", email: "open@x.com" });
        const hidden = protect("hidden@x.com");
        expect(hidden).toMatchObject({ state: "masked", masked: "h******@x.com" });
        expect(JSON.stringify(hidden)).not.toContain("hidden@");
        expect(protect(null)).toBeNull();
        expect(protect("  ")).toBeNull();
    });

    it("shows everything unmasked on a paid plan", async () => {
        vi.mocked(BillingService.ensureCredit).mockResolvedValue(credit("PROFESSIONAL"));
        const protect = await ContactRevealService.protector(tenant, ["a@x.com"]);
        expect(protect("a@x.com")).toEqual({ state: "revealed", email: "a@x.com" });
        expect(ContactRevealRepository.findUnlockedHashes).not.toHaveBeenCalled();
    });

    it("masks with no token for a viewer without a workspace", async () => {
        const protect = await ContactRevealService.protector(null, ["a@x.com"]);
        expect(protect("a@x.com")).toEqual({ state: "masked", masked: "a******@x.com", token: null });
        expect(BillingService.ensureCredit).not.toHaveBeenCalled();
    });

    it("fails closed — masked — when the lookup errors (e.g. migration not applied)", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.mocked(BillingService.ensureCredit).mockRejectedValue(new Error('relation "UnlockedContact" does not exist'));
        const protect = await ContactRevealService.protector(tenant, ["a@x.com"]);
        expect(protect("a@x.com")).toMatchObject({ state: "masked" });
    });
});

describe("ContactRevealService.reveal", () => {
    afterEach(() => vi.clearAllMocks());

    it("spends one free reveal and returns the address", async () => {
        vi.mocked(BillingService.ensureCredit).mockResolvedValue(credit("STARTER"));
        vi.mocked(ContactRevealRepository.spendFreeReveal).mockResolvedValue("unlocked");
        vi.mocked(ContactRevealRepository.freeRevealsUsed).mockResolvedValue(3);

        const result = await ContactRevealService.reveal(tenant, sealEmail("a@x.com", WS));
        expect(result).toMatchObject({ email: "a@x.com", charged: true, quota: { freeUsed: 3, freeRemaining: 7 } });
        expect(ContactRevealRepository.spendFreeReveal).toHaveBeenCalledWith({
            workspaceId: WS,
            userId: "user_1",
            emailHash: emailHash("a@x.com"),
            limit: FREE_REVEAL_LIMIT,
        });
    });

    it("does not charge for an address already unlocked", async () => {
        vi.mocked(BillingService.ensureCredit).mockResolvedValue(credit("STARTER"));
        vi.mocked(ContactRevealRepository.spendFreeReveal).mockResolvedValue("already-unlocked");
        vi.mocked(ContactRevealRepository.freeRevealsUsed).mockResolvedValue(10);
        const result = await ContactRevealService.reveal(tenant, sealEmail("a@x.com", WS));
        expect(result).toMatchObject({ email: "a@x.com", charged: false });
    });

    it("answers 402 with the quota once the free reveals are gone", async () => {
        vi.mocked(BillingService.ensureCredit).mockResolvedValue(credit("STARTER"));
        vi.mocked(ContactRevealRepository.spendFreeReveal).mockResolvedValue("limit-reached");
        vi.mocked(ContactRevealRepository.freeRevealsUsed).mockResolvedValue(10);

        const error = await ContactRevealService.reveal(tenant, sealEmail("a@x.com", WS)).catch((e) => e);
        expect(error).toBeInstanceOf(RevealLimitReachedError);
        expect(error.statusCode).toBe(402);
        expect(error.details).toMatchObject({ code: "REVEAL_LIMIT_REACHED", quota: { freeRemaining: 0 } });
        expect(error.message).not.toContain("a@x.com");
    });

    it("never touches the free counter on a paid plan", async () => {
        vi.mocked(BillingService.ensureCredit).mockResolvedValue(credit("ENTERPRISE"));
        vi.mocked(ContactRevealRepository.freeRevealsUsed).mockResolvedValue(0);
        const result = await ContactRevealService.reveal(tenant, sealEmail("a@x.com", WS));
        expect(result).toMatchObject({ email: "a@x.com", charged: false, quota: { unlimited: true } });
        expect(ContactRevealRepository.spendFreeReveal).not.toHaveBeenCalled();
    });

    it("rejects a token sealed for another workspace without spending", async () => {
        const error = await ContactRevealService.reveal(tenant, sealEmail("a@x.com", "ws_2")).catch((e) => e);
        expect(error.statusCode).toBe(400);
        expect(ContactRevealRepository.spendFreeReveal).not.toHaveBeenCalled();
    });
});

describe("client reveal outcome", () => {
    const quota = (remaining: number, unlimited = false): RevealQuotaDTO => ({
        plan: unlimited ? "PROFESSIONAL" : "STARTER",
        unlimited,
        freeLimit: 10,
        freeUsed: 10 - remaining,
        freeRemaining: remaining,
    });

    it("labels the remaining allowance", () => {
        expect(quotaLabel(quota(7))).toBe("7/10 free reveals left");
    });

    it("goes straight to the paywall only for a spent free workspace", () => {
        expect(shouldShowPaywall(quota(0))).toBe(true);
        expect(shouldShowPaywall(quota(1))).toBe(false);
        expect(shouldShowPaywall(quota(0, true))).toBe(false);
        expect(shouldShowPaywall(null)).toBe(false);
    });

    it("maps responses to revealed / paywall / error", () => {
        expect(interpretRevealResponse(200, { email: "a@x.com", quota: quota(6) })).toEqual({
            kind: "revealed",
            email: "a@x.com",
            quota: quota(6),
        });
        expect(
            interpretRevealResponse(402, { error: { message: "x", details: { code: "REVEAL_LIMIT_REACHED", quota: quota(0) } } })
        ).toEqual({ kind: "paywall", quota: quota(0) });
        expect(interpretRevealResponse(500, null)).toMatchObject({ kind: "error" });
        expect(interpretRevealResponse(400, { error: { message: "Reload" } })).toEqual({ kind: "error", message: "Reload" });
    });

    it("reads the quota, and treats a failed read as unknown rather than blocking", () => {
        expect(interpretQuotaResponse(200, { quota: quota(10) })).toEqual(quota(10));
        // A failed read must not lock anyone out — the server decides on POST.
        expect(interpretQuotaResponse(500, null)).toBeNull();
        expect(interpretQuotaResponse(401, null)).toBeNull();
    });
});
