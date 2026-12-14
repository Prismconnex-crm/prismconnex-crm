import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { ZoomIntegrationError, zoomApiError } from "@/lib/integrations/meetings/errors";
import { ZoomMeetingService } from "@/services/zoom-meeting.service";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return jsonOk(await ZoomMeetingService.status(tenant));
    } catch (error) {
        return jsonError(error instanceof ZoomIntegrationError ? zoomApiError(error) : error);
    }
}
