import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { CalendarIntegrationError, calendarCredentials } from "@/lib/integrations/calendar/oauth";
import { providerErrorToCode } from "@/lib/integrations/calendar/errors";
import { GMAIL_STATE_COOKIE, openGmailState } from "@/lib/integrations/gmail/oauth";
import { gmailReturn } from "@/lib/integrations/gmail/route-helpers";
import { GmailIntegrationService } from "@/services/gmail-integration.service";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
    const finish = (error?: unknown) => {
        const response = gmailReturn(req, error);
        response.cookies.set(GMAIL_STATE_COOKIE, "", { path: "/api/integrations/gmail", maxAge: 0 });
        return response;
    };
    try {
        const { encryptionKey } = calendarCredentials("google");
        const state = openGmailState(req.cookies.get(GMAIL_STATE_COOKIE)?.value, encryptionKey);
        if (req.nextUrl.searchParams.get("state") !== state.state) throw new CalendarIntegrationError("invalid_state");
        const providerError = req.nextUrl.searchParams.get("error");
        if (providerError) throw new CalendarIntegrationError(providerErrorToCode(providerError));
        const code = req.nextUrl.searchParams.get("code");
        if (!code) throw new CalendarIntegrationError("missing_code");
        const tenant = await resolveTenant();
        if (!tenant) throw new CalendarIntegrationError("not_signed_in");
        if (tenant.userId !== state.userId || tenant.workspaceId !== state.workspaceId) throw new CalendarIntegrationError("invalid_state");
        await GmailIntegrationService.complete(tenant, { code, verifier: state.verifier, redirectUri: state.redirectUri });
        return finish();
    } catch (error) { return finish(error); }
}
