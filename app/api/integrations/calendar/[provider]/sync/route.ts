import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { BadRequestError, UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateQuery } from "@/lib/http/validate";
import { isCalendarProvider } from "@/lib/integrations/calendar/providers";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";
import { calendarApiError } from "@/lib/integrations/calendar/route-helpers";
import { CalendarSyncQuerySchema } from "@/models/calendar-integration";
import { CalendarIntegrationService } from "@/services/calendar-integration.service";

export const dynamic = "force-dynamic";

/**
 * GET ?calendarIds=primary,abc@group.calendar.google.com&from=<ISO>&to=<ISO>
 *
 * The in-app calendar's read: events from every selected calendar of the
 * caller's own connection for the visible range, plus per-calendar failures
 * and the last successful sync time. Tokens never leave the server.
 */
export async function GET(req: NextRequest, { params }: { params: { provider: string } }) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        if (!isCalendarProvider(params.provider)) throw new BadRequestError("Unsupported calendar provider");

        const query = validateQuery(CalendarSyncQuerySchema, Object.fromEntries(req.nextUrl.searchParams.entries()));
        return jsonOk(await CalendarIntegrationService.syncEvents(tenant, params.provider, query));
    } catch (error) {
        return jsonError(error instanceof CalendarIntegrationError ? calendarApiError(error) : error);
    }
}
