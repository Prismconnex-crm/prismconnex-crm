import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { NotificationService } from "@/services/notification.service";

export const dynamic = "force-dynamic";

export async function POST() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk(await NotificationService.markAllRead(tenant));
    } catch (error) { return jsonError(error); }
}
