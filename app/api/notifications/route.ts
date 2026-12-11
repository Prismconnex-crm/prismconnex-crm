import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateQuery } from "@/lib/http/validate";
import { NotificationListQuerySchema } from "@/models/notification";
import { NotificationService } from "@/services/notification.service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const options = validateQuery(NotificationListQuerySchema, Object.fromEntries(req.nextUrl.searchParams));
        return jsonOk(await NotificationService.list(tenant, options), 200, { 'Cache-Control': 'private, no-store' });
    } catch (error) { return jsonError(error); }
}
export async function DELETE() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk(await NotificationService.clearAll(tenant), 200, { 'Cache-Control': 'private, no-store' });
    } catch (error) { return jsonError(error); }
}
