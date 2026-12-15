import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonOk, jsonError } from "@/lib/http/response";
import { validateQuery } from "@/lib/http/validate";
import { LeadCompanySearchQuerySchema } from "@/models/lead";
import { LeadCompanySearchService } from "@/services/lead-company-search.service";

export const dynamic = "force-dynamic";

/** GET /api/leads/company-search?q=&limit=&offset= — Companies-module search for the Leads page. */
export async function GET(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();

        const params = Object.fromEntries(new URL(req.url).searchParams);
        const query = validateQuery(LeadCompanySearchQuerySchema, params);
        return jsonOk(await new LeadCompanySearchService(tenant).search(query));
    } catch (err) {
        return jsonError(err);
    }
}
