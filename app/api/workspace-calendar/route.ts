import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonOk, jsonError } from "@/lib/http/response";
import { hasPermission, Role } from "@/lib/rbac/authorize";

export const dynamic = "force-dynamic";
export async function GET() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk({ calendar: {
            id: "workspace", name: "PrismConnex Calendar", primary: true,
            canEdit: hasPermission(tenant.role, Role.SALES_REP), timeZone: null, color: "#4f46e5",
        } });
    } catch (error) { return jsonError(error); }
}
