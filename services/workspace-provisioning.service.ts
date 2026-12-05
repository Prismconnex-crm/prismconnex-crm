import { prisma } from "@/lib/db/prisma";
import { DEFAULT_MEMBERSHIP_ORDER } from "@/lib/auth/membership-order";
import { BillingService } from "@/services/billing.service";

/**
 * Guarantees every signed-in user has a default workspace.
 *
 * Called at every sign-in (password, MFA, OAuth, mock) and, as a fallback, by
 * resolveTenant() — so a session can never resolve to "no workspace". Without
 * one, every workspace-scoped feature (credits, the free email reveals, leads)
 * had nothing to attach to and the UI fell back to dead states.
 *
 * Idempotent and race-safe: the whole find-or-create runs in one transaction
 * holding a Postgres advisory lock keyed on the email, so the parallel API
 * calls a page fires on first load serialize, and only the first creates.
 * A user who already belongs to any workspace is never given another.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DefaultWorkspace = {
    userId: string;
    workspaceId: string;
    role: string;
    /** True when this call created the workspace. */
    created: boolean;
};

/** "Asha's workspace" from "asha.k@acme.com"; the name is editable in onboarding/settings. */
export function defaultWorkspaceName(email: string, name?: string | null): string {
    const base = name?.trim().split(/\s+/)[0] || email.split("@")[0].split(/[._+-]/)[0] || "My";
    const cleaned = base.charAt(0).toUpperCase() + base.slice(1);
    return `${cleaned.slice(0, 40)}'s workspace`;
}

export class WorkspaceProvisioningService {
    static async ensureDefaultWorkspace(params: {
        /** auth.users.id for Supabase sessions; anything else (mock "demo-user") is ignored. */
        supabaseUserId?: string | null;
        email: string;
        name?: string | null;
    }): Promise<DefaultWorkspace> {
        const email = params.email.trim();
        if (!email) throw new Error("ensureDefaultWorkspace needs an email.");
        const supabaseUserId =
            params.supabaseUserId && UUID_PATTERN.test(params.supabaseUserId) ? params.supabaseUserId : null;

        const result = await prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${"pcx-default-ws:" + email.toLowerCase()}))`;

            const include = { memberships: { orderBy: [...DEFAULT_MEMBERSHIP_ORDER] } };
            let user =
                (supabaseUserId ? await tx.user.findUnique({ where: { supabaseUserId }, include }) : null) ??
                (await tx.user.findUnique({ where: { email }, include }));

            if (!user) {
                user = await tx.user.create({
                    data: { email, name: params.name?.trim() || email.split("@")[0], supabaseUserId },
                    include,
                });
            } else if (supabaseUserId && !user.supabaseUserId) {
                // Link a record first created by email (seeded/demo) to its auth user.
                user = await tx.user.update({ where: { id: user.id }, data: { supabaseUserId }, include });
            }

            const existing = user.memberships[0];
            if (existing) {
                return { userId: user.id, workspaceId: existing.workspaceId, role: existing.role, created: false };
            }

            const workspace = await tx.workspace.create({
                data: { name: defaultWorkspaceName(email, params.name), region: "EU" },
            });
            await tx.membership.create({ data: { userId: user.id, workspaceId: workspace.id, role: "ADMIN" } });
            await tx.workspaceSettings.create({ data: { workspaceId: workspace.id } });
            return { userId: user.id, workspaceId: workspace.id, role: "ADMIN", created: true };
        });

        if (result.created) {
            // The free tier, including FREE_REVEAL_LIMIT email reveals, from the
            // first request. Best effort: ensureCredit also runs lazily on read.
            await BillingService.ensureCredit(result.workspaceId).catch((error) => {
                console.warn("[workspace-provisioning] credit row deferred:", error);
            });
        }
        return result;
    }
}
