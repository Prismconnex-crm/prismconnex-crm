import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { NextRequest } from "next/server";
import { gmailApiError, gmailJson, assertGmailSameOrigin } from "@/lib/integrations/gmail/route-helpers";
import { GmailIntegrationService } from "@/services/gmail-integration.service";

export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        assertGmailSameOrigin(req);
        return gmailJson(await GmailIntegrationService.check(tenant));
    } catch (error) { return gmailApiError(error); }
}
