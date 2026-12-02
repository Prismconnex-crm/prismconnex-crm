import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { gmailApiError, gmailJson } from "@/lib/integrations/gmail/route-helpers";
import { GmailIdSchema } from "@/models/gmail-integration";
import { GmailIntegrationService } from "@/services/gmail-integration.service";

export const dynamic = "force-dynamic";
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return gmailJson(await GmailIntegrationService.getMessage(tenant, GmailIdSchema.parse(params.id)));
    } catch (error) { return gmailApiError(error); }
}
