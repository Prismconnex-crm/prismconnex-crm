import { resolveTenant } from "@/lib/auth/tenant";

/**
 * The workspace a contact-email response is masked for, or null.
 * Null (no workspace, or tenant lookup failed) means "masked, not revealable" —
 * never "unmasked": every failure here errs on the side of hiding the address.
 */
export async function revealViewer(): Promise<{ workspaceId: string; userId: string } | null> {
    try {
        const tenant = await resolveTenant();
        return tenant ? { workspaceId: tenant.workspaceId, userId: tenant.userId } : null;
    } catch {
        return null;
    }
}
