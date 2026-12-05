import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveOnboardingState, resolveTenant } from "@/lib/auth/tenant";
import { DEFAULT_MEMBERSHIP_ORDER } from "@/lib/auth/membership-order";
import { prisma } from "@/lib/db/prisma";
import { getSessionPayload } from "@/lib/auth/session";
import { WorkspaceProvisioningService } from "@/services/workspace-provisioning.service";

/**
 * A user in two workspaces must resolve to the same one on every request.
 * Unordered, Postgres may return memberships in any order, which silently
 * swapped the tenant — and with it credits and unlocked contact emails.
 */

vi.mock("@/lib/auth/session", () => ({ getSessionPayload: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { user: { findUnique: vi.fn() } } }));
vi.mock("@/services/workspace-provisioning.service", () => ({
    WorkspaceProvisioningService: { ensureDefaultWorkspace: vi.fn() },
}));

const SUB = "e24ff740-a002-44dd-9735-e519caeddd2a";
const user = {
    id: "user_1",
    memberships: [
        { workspaceId: "ws_first", role: "ADMIN" },
        { workspaceId: "ws_second", role: "VIEWER" },
    ],
};

describe("resolveTenant membership order", () => {
    afterEach(() => vi.clearAllMocks());

    it("asks for memberships oldest-first and takes the first", async () => {
        vi.mocked(getSessionPayload).mockResolvedValue({ sub: SUB, email: "a@b.c" } as never);
        vi.mocked(prisma.user.findUnique).mockResolvedValue(user as never);

        const tenant = await resolveTenant();

        expect(prisma.user.findUnique).toHaveBeenCalledWith({
            where: { supabaseUserId: SUB },
            include: { memberships: { orderBy: [...DEFAULT_MEMBERSHIP_ORDER] } },
        });
        expect(tenant).toMatchObject({ workspaceId: "ws_first", role: "ADMIN" });
    });

    it("orders the email fallback lookup the same way", async () => {
        vi.mocked(getSessionPayload).mockResolvedValue({ sub: "demo-user", email: "a@b.c" } as never);
        vi.mocked(prisma.user.findUnique).mockResolvedValue(user as never);

        await resolveTenant();

        expect(prisma.user.findUnique).toHaveBeenCalledWith({
            where: { email: "a@b.c" },
            include: { memberships: { orderBy: [...DEFAULT_MEMBERSHIP_ORDER] } },
        });
    });

    it("sign-in always lands in the provisioned default workspace", async () => {
        vi.mocked(WorkspaceProvisioningService.ensureDefaultWorkspace).mockResolvedValue({
            userId: "user_1",
            workspaceId: "ws_first",
            role: "ADMIN",
            created: false,
        });
        await expect(resolveOnboardingState({ supabaseUserId: SUB, email: "a@b.c" })).resolves.toEqual({
            onboarded: true,
            workspaceId: "ws_first",
        });
    });

    it("provisions a workspace instead of returning null for a user without one", async () => {
        vi.mocked(getSessionPayload).mockResolvedValue({ sub: "demo-user", email: "new@b.c" } as never);
        vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
        vi.mocked(WorkspaceProvisioningService.ensureDefaultWorkspace).mockResolvedValue({
            userId: "user_new",
            workspaceId: "ws_new",
            role: "ADMIN",
            created: true,
        });

        await expect(resolveTenant()).resolves.toEqual({
            userId: "user_new",
            email: "new@b.c",
            workspaceId: "ws_new",
            role: "ADMIN",
        });
        expect(WorkspaceProvisioningService.ensureDefaultWorkspace).toHaveBeenCalledWith({
            supabaseUserId: "demo-user",
            email: "new@b.c",
        });
    });

    it("does not provision on the normal path", async () => {
        vi.mocked(getSessionPayload).mockResolvedValue({ sub: SUB, email: "a@b.c" } as never);
        vi.mocked(prisma.user.findUnique).mockResolvedValue(user as never);
        await resolveTenant();
        expect(WorkspaceProvisioningService.ensureDefaultWorkspace).not.toHaveBeenCalled();
    });

    it("still returns null with no session", async () => {
        vi.mocked(getSessionPayload).mockResolvedValue(null as never);
        await expect(resolveTenant()).resolves.toBeNull();
        expect(WorkspaceProvisioningService.ensureDefaultWorkspace).not.toHaveBeenCalled();
    });

    it("orders by join time with a stable tiebreak", () => {
        expect(DEFAULT_MEMBERSHIP_ORDER).toEqual([{ createdAt: "asc" }, { id: "asc" }]);
    });
});
