import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { NextRequest } from "next/server";
import { gmailApiError, gmailJson, assertGmailSameOrigin } from "@/lib/integrations/gmail/route-helpers";
import { gmailRedirectUri } from "@/lib/integrations/gmail/oauth";
import { appOrigin } from "@/lib/integrations/calendar/route-helpers";
import { GmailIntegrationService } from "@/services/gmail-integration.service";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const data = await GmailIntegrationService.status(tenant);
        const redirectUri = gmailRedirectUri(appOrigin(req));
        return gmailJson({ ...data, redirectUri });
    } catch (error) { return gmailApiError(error); }
}
export async function DELETE(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        assertGmailSameOrigin(req);
        await GmailIntegrationService.disconnect(tenant);
        return gmailJson({ ok: true });
    } catch (error) { return gmailApiError(error); }
}
