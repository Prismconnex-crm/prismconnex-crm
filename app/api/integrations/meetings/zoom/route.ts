import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { BadRequestError, UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { CreateZoomMeetingSchema } from "@/models/meeting-integration";
import { ZoomIntegrationError, zoomApiError } from "@/lib/integrations/meetings/errors";
import { ZoomMeetingService } from "@/services/zoom-meeting.service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();

        const body = await req.json().catch(() => null);
        const parsed = CreateZoomMeetingSchema.safeParse(body);
        if (!parsed.success) {
            throw new BadRequestError("Check the meeting details and try again.", parsed.error.flatten());
        }

        return jsonOk(await ZoomMeetingService.createMeeting(tenant, parsed.data), 201);
    } catch (error) {
        return jsonError(error instanceof ZoomIntegrationError ? zoomApiError(error) : error);
    }
}
