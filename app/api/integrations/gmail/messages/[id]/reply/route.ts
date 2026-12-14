import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { gmailApiError, gmailJson, assertGmailSameOrigin } from "@/lib/integrations/gmail/route-helpers";
import { GmailIdSchema, GmailReplySchema } from "@/models/gmail-integration";
import { GmailIntegrationService } from "@/services/gmail-integration.service";

export const dynamic = "force-dynamic";
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        assertGmailSameOrigin(req);
        return gmailJson(await GmailIntegrationService.replyMessage(tenant, GmailIdSchema.parse(params.id), GmailReplySchema.parse(await req.json())));
    } catch (error) { return gmailApiError(error); }
}
