import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonOk, jsonError } from "@/lib/http/response";
import { validateQuery } from "@/lib/http/validate";
import { CalendarEventListQuerySchema } from "@/models/calendar-integration";
import { WorkspaceCalendarService } from "@/services/workspace-calendar.service";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const { from, to } = validateQuery(CalendarEventListQuerySchema, Object.fromEntries(req.nextUrl.searchParams));
        return jsonOk({ events: await WorkspaceCalendarService.list(tenant, from, to), failures: [], syncedAt: new Date().toISOString() });
    } catch (error) { return jsonError(error); }
}
export async function POST(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk({ event: await WorkspaceCalendarService.create(tenant, await req.json().catch(() => null)) }, 201);
    } catch (error) { return jsonError(error); }
}
