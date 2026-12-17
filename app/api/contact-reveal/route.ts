import { z } from "zod";

import { resolveTenant } from "@/lib/auth/tenant";
import { requireSessionUser } from "@/lib/auth/require-session";
import { ForbiddenError, UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { ContactRevealService } from "@/services/contact-reveal.service";

export const dynamic = "force-dynamic";

const RevealSchema = z.object({ token: z.string().min(1).max(1024) });
const NO_STORE = { "Cache-Control": "no-store, private" };

/**
 * The workspace's reveal allowance. resolveTenant() provisions a default
 * workspace for any signed-in user, so a new account reads 10/10 at once.
 */
export async function GET() {
    try {
        await requireSessionUser();
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk({ quota: await ContactRevealService.getQuota(tenant.workspaceId) }, 200, NO_STORE);
    } catch (error) {
        return jsonError(error);
    }
}

/**
 * Reveals one masked email: `{ token }` → `{ email, quota, charged }`.
 * 402 with `details.code = "REVEAL_LIMIT_REACHED"` once the free reveals are spent.
 */
export async function POST(request: Request) {
    try {
        await requireSessionUser();
        const tenant = await resolveTenant();
        if (!tenant) throw new ForbiddenError("Sign in to a workspace to reveal emails.");
        const { token } = validateBody(RevealSchema, await request.json().catch(() => null));
        const result = await ContactRevealService.reveal(
            { workspaceId: tenant.workspaceId, userId: tenant.userId },
            token
        );
        return jsonOk(result, 200, NO_STORE);
    } catch (error) {
        return jsonError(error);
    }
}
