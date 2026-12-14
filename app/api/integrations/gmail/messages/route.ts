import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { gmailApiError, gmailJson, assertGmailSameOrigin } from "@/lib/integrations/gmail/route-helpers";
import { GmailListSchema, GmailSendSchema } from "@/models/gmail-integration";
import { GmailIntegrationService } from "@/services/gmail-integration.service";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const params = GmailListSchema.parse(Object.fromEntries(req.nextUrl.searchParams));
        return gmailJson(await GmailIntegrationService.listMessages(tenant, params));
    } catch (error) { return gmailApiError(error); }
}
export async function POST(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        assertGmailSameOrigin(req);
        const input = GmailSendSchema.parse(await req.json());
        return gmailJson(await GmailIntegrationService.sendMessage(tenant, input));
    } catch (error) { return gmailApiError(error); }
}
