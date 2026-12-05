import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Every signed-in user must end up with exactly one default workspace — never
 * none (dead reveal buttons), never a second one on a later sign-in.
 */

type Membership = { workspaceId: string; role: string };
type FakeUser = { id: string; email: string; name: string | null; supabaseUserId: string | null; memberships: Membership[] };

const db = { users: [] as FakeUser[], workspaces: [] as { id: string; name: string }[], settings: [] as string[], locks: [] as string[] };

const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        db.locks.push(String(values[0]));
        return [{ locked: 1 }];
    }),
    user: {
        findUnique: vi.fn(async ({ where }: { where: { email?: string; supabaseUserId?: string } }) =>
            db.users.find((u) => (where.email ? u.email === where.email : u.supabaseUserId === where.supabaseUserId)) ?? null
        ),
        create: vi.fn(async ({ data }: { data: Omit<FakeUser, "id" | "memberships"> }) => {
            const user = { id: `user_${db.users.length + 1}`, memberships: [], ...data } as FakeUser;
            db.users.push(user);
            return user;
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<FakeUser> }) => {
            const user = db.users.find((u) => u.id === where.id)!;
            Object.assign(user, data);
            return user;
        }),
    },
    workspace: {
        create: vi.fn(async ({ data }: { data: { name: string } }) => {
            const ws = { id: `ws_${db.workspaces.length + 1}`, name: data.name };
            db.workspaces.push(ws);
            return ws;
        }),
    },
    membership: {
        create: vi.fn(async ({ data }: { data: { userId: string; workspaceId: string; role: string } }) => {
            db.users.find((u) => u.id === data.userId)!.memberships.push({ workspaceId: data.workspaceId, role: data.role });
        }),
    },
    workspaceSettings: { create: vi.fn(async ({ data }: { data: { workspaceId: string } }) => db.settings.push(data.workspaceId)) },
};

vi.mock("@/lib/db/prisma", () => ({ prisma: { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) } }));
vi.mock("@/services/billing.service", () => ({ BillingService: { ensureCredit: vi.fn(async () => ({})) } }));

import { BillingService } from "@/services/billing.service";
import { WorkspaceProvisioningService, defaultWorkspaceName } from "@/services/workspace-provisioning.service";

const SUB = "e24ff740-a002-44dd-9735-e519caeddd2a";

describe("WorkspaceProvisioningService.ensureDefaultWorkspace", () => {
    afterEach(() => {
        db.users = [];
        db.workspaces = [];
        db.settings = [];
        db.locks = [];
        vi.clearAllMocks();
    });

    it("creates the user, an ADMIN workspace with settings, and the free-tier credit row", async () => {
        const result = await WorkspaceProvisioningService.ensureDefaultWorkspace({ supabaseUserId: SUB, email: "asha.k@acme.com" });

        expect(result).toEqual({ userId: "user_1", workspaceId: "ws_1", role: "ADMIN", created: true });
        expect(db.users[0]).toMatchObject({ email: "asha.k@acme.com", supabaseUserId: SUB });
        expect(db.workspaces[0].name).toBe("Asha's workspace");
        expect(db.settings).toEqual(["ws_1"]);
        expect(BillingService.ensureCredit).toHaveBeenCalledWith("ws_1");
        expect(db.locks).toEqual(["pcx-default-ws:asha.k@acme.com"]);
    });

    it("is idempotent: a second sign-in returns the same workspace", async () => {
        await WorkspaceProvisioningService.ensureDefaultWorkspace({ supabaseUserId: SUB, email: "a@acme.com" });
        const again = await WorkspaceProvisioningService.ensureDefaultWorkspace({ supabaseUserId: SUB, email: "a@acme.com" });
        expect(again).toMatchObject({ workspaceId: "ws_1", created: false });
        expect(db.workspaces).toHaveLength(1);
    });

    it("attaches an existing user's first workspace and never adds another", async () => {
        db.users.push({
            id: "u_existing",
            email: "old@acme.com",
            name: "Old",
            supabaseUserId: null,
            memberships: [{ workspaceId: "ws_old", role: "VIEWER" }],
        });
        const result = await WorkspaceProvisioningService.ensureDefaultWorkspace({ supabaseUserId: SUB, email: "old@acme.com" });
        expect(result).toEqual({ userId: "u_existing", workspaceId: "ws_old", role: "VIEWER", created: false });
        expect(db.users[0].supabaseUserId).toBe(SUB); // linked to its auth user
        expect(db.workspaces).toHaveLength(0);
    });

    it("handles mock sign-in: no auth id, user created by email", async () => {
        const result = await WorkspaceProvisioningService.ensureDefaultWorkspace({ supabaseUserId: "demo-user", email: "owner@prismconnex.demo" });
        expect(result.created).toBe(true);
        expect(db.users[0].supabaseUserId).toBeNull();
    });

    it("still returns the workspace if the credit row cannot be written yet", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.mocked(BillingService.ensureCredit).mockRejectedValueOnce(new Error("db hiccup"));
        await expect(
            WorkspaceProvisioningService.ensureDefaultWorkspace({ email: "x@acme.com" })
        ).resolves.toMatchObject({ created: true });
    });
});

describe("defaultWorkspaceName", () => {
    it("uses the first name, else the email's first token", () => {
        expect(defaultWorkspaceName("a@b.com", "priya sharma")).toBe("Priya's workspace");
        expect(defaultWorkspaceName("raj.k@b.com")).toBe("Raj's workspace");
    });
});
