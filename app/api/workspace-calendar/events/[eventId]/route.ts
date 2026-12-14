import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonOk, jsonError } from "@/lib/http/response";
import { WorkspaceCalendarService } from "@/services/workspace-calendar.service";

export const dynamic = "force-dynamic";
type Context = { params: { eventId: string } };
export async function PATCH(req: NextRequest, { params }: Context) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk({ event: await WorkspaceCalendarService.update(tenant, params.eventId, await req.json().catch(() => null)) });
    } catch (error) { return jsonError(error); }
}
export async function DELETE(_req: NextRequest, { params }: Context) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        await WorkspaceCalendarService.delete(tenant, params.eventId);
        return jsonOk({ deleted: true });
    } catch (error) { return jsonError(error); }
}
