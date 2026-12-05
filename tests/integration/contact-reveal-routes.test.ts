import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveTenant } from "@/lib/auth/tenant";
import { GET as listExhibitors } from "@/app/api/exhibitors/route";
import { POST as reveal } from "@/app/api/contact-reveal/route";

/**
 * Wire-level: the routes that return third-party contacts must carry masked
 * emails only, and the reveal route must refuse sessions with no workspace.
 */

vi.mock("@/lib/auth/require-session", () => ({ requireSessionUser: vi.fn(async () => ({ id: "u1" })) }));
vi.mock("@/lib/auth/session", () => ({ getSessionPayload: vi.fn(async () => ({ sub: "u1" })) }));
vi.mock("@/lib/auth/tenant", () => ({ resolveTenant: vi.fn() }));
vi.mock("@/services/billing.service", () => ({
    BillingService: { ensureCredit: vi.fn(async () => ({ workspaceId: "ws_1", plan: "STARTER" })) },
}));
vi.mock("@/repositories/contact-reveal.repository", () => ({
    ContactRevealRepository: {
        findUnlockedHashes: vi.fn(async () => new Set()),
        freeRevealsUsed: vi.fn(async () => 2),
        spendFreeReveal: vi.fn(async () => "unlocked"),
        recordUnlock: vi.fn(),
    },
}));
vi.mock("@/lib/db/prisma", () => ({
    prisma: {
        eventExhibitor: {
            count: vi.fn(async () => 1),
            findMany: vi.fn(async () => [
                {
                    id: "ex1",
                    eventSlug: "some-show",
                    companyName: "4Matrix",
                    email: "indrani@4matrix.com",
                    firstName: "Indrani",
                    lastName: null,
                    categories: [],
                },
            ]),
        },
    },
}));

const tenant = { userId: "u1", email: "a@b.c", workspaceId: "ws_1", role: "ADMIN" };

describe("contact reveal routes", () => {
    afterEach(() => vi.clearAllMocks());

    it("GET /api/exhibitors returns a masked email and a token, never the address", async () => {
        vi.mocked(resolveTenant).mockResolvedValue(tenant as never);
        const res = await listExhibitors(new Request("http://x/api/exhibitors?eventSlug=some-show"));
        const text = await res.text();
        expect(res.status).toBe(200);
        expect(text).not.toContain("indrani@");
        const body = JSON.parse(text);
        expect(body.items[0].email).toMatchObject({ state: "masked", masked: "i******@4matrix.com" });
        expect(body.items[0].email.token).toMatch(/^r1\./);
    });

    it("POST /api/contact-reveal reveals the sealed address and reports the quota", async () => {
        vi.mocked(resolveTenant).mockResolvedValue(tenant as never);
        const list = await listExhibitors(
            new Request("http://x/api/exhibitors?eventSlug=some-show")
        );
        const token = (await list.json()).items[0].email.token;

        const res = await reveal(new Request("http://x/api/contact-reveal", { method: "POST", body: JSON.stringify({ token }) }));
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ email: "indrani@4matrix.com", charged: true, quota: { freeRemaining: 8 } });
    });

    it("POST /api/contact-reveal is 403 without a workspace", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.mocked(resolveTenant).mockResolvedValue(null);
        const res = await reveal(new Request("http://x/api/contact-reveal", { method: "POST", body: JSON.stringify({ token: "r1.x" }) }));
        expect(res.status).toBe(403);
    });
});
