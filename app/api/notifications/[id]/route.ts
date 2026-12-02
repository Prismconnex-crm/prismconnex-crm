import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { UpdateNotificationSchema } from "@/models/notification";
import { NotificationService } from "@/services/notification.service";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const body = validateBody(UpdateNotificationSchema, await req.json());
        return jsonOk(await NotificationService.markRead(tenant, params.id, body.read));
    } catch (error) { return jsonError(error); }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk(await NotificationService.delete(tenant, params.id));
    } catch (error) { return jsonError(error); }
}
