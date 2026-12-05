import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError } from "@/lib/http/response";
import { NewMailService } from "@/services/new-mail.service";

export const dynamic = "force-dynamic";
export async function GET() {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        return Response.json(await NewMailService.snapshot(tenant), { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) { return jsonError(error); }
}
