import { prisma } from "@/lib/db/prisma";
import { DEFAULT_MEMBERSHIP_ORDER } from "./membership-order";
import { getSessionPayload } from "./session";
import { WorkspaceProvisioningService } from "@/services/workspace-provisioning.service";

export { DEFAULT_MEMBERSHIP_ORDER };

export type TenantContext = {
    userId: string;
    email: string;
    workspaceId: string;
    role: string; // ADMIN | SALES_REP | SUPPORT | VIEWER
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Finds the CRM User record behind a session.
 *
 * Prefers supabaseUserId (auth.users.id) because a Supabase user can change
 * their email address, which would otherwise orphan their workspace. Falls back
 * to email so records that predate Supabase Auth — the seeded demo user, and the
 * fixtures in tests/integration — still resolve.
 */
async function findSessionUser(sub: string, email: string) {
    if (UUID_PATTERN.test(sub)) {
        const byAuthId = await prisma.user.findUnique({
            where: { supabaseUserId: sub },
            include: { memberships: { orderBy: [...DEFAULT_MEMBERSHIP_ORDER] } },
        });
        if (byAuthId) return byAuthId;
    }

    return prisma.user.findUnique({
        where: { email },
        include: { memberships: { orderBy: [...DEFAULT_MEMBERSHIP_ORDER] } },
    });
}

/**
 * The signed-in user's tenant. Never null for a signed-in session with an
 * email: a user with no CRM record or no workspace yet (mock sign-in, a new
 * account, a session minted before auto-provisioning) gets their default
 * workspace created here, so every workspace-scoped feature works at once.
 * Returns null only when there is no session.
 */
export async function resolveTenant(): Promise<TenantContext | null> {
    const payload = await getSessionPayload();
    if (!payload || !payload.sub || !payload.email) return null;

    const email = payload.email as string;
    const user = await findSessionUser(payload.sub as string, email);
    const membership = user?.memberships[0];

    if (user && membership) {
        return { userId: user.id, email, workspaceId: membership.workspaceId, role: membership.role as string };
    }

    const provisioned = await WorkspaceProvisioningService.ensureDefaultWorkspace({
        supabaseUserId: payload.sub as string,
        email,
    });
    return { userId: provisioned.userId, email, workspaceId: provisioned.workspaceId, role: provisioned.role };
}

/**
 * The workspace a sign-in lands in, attaching or creating it if needed.
 *
 * Every sign-in route calls this before minting the session, so a user always
 * arrives with a workspace (and its free tier) and is never sent through a
 * workspace-setup step. `onboarded` is therefore always true; it stays in the
 * return shape because the routes write it to the pcx_onboarded cookie.
 */
export async function resolveOnboardingState(params: { supabaseUserId: string | null; email: string; name?: string | null }) {
    const workspace = await WorkspaceProvisioningService.ensureDefaultWorkspace(params);
    return { onboarded: true, workspaceId: workspace.workspaceId };
}
