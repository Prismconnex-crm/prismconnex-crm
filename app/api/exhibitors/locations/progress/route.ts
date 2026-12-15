import { resolveTenant } from "@/lib/auth/tenant";
import { authorize, Role } from "@/lib/rbac/authorize";
import { BadRequestError, UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { getLocationProgress } from "@/lib/exhibitors/location-service";
import { LOCATION_ENRICHMENT_EVENTS } from "@/lib/exhibitors/locations";

export const dynamic = "force-dynamic";

/**
 * Location-import progress for an event (ADMIN only):
 * GET /api/exhibitors/locations/progress?event=<slug>
 * The counts always sum to the eligible exhibitor total (`reconciles`).
 * Read-only — the import itself runs as scripts/enrich-exhibitor-locations.mjs.
 */
export async function GET(request: Request) {
  try {
    const tenant = await resolveTenant();
    if (!tenant) throw new UnauthorizedError("Sign in to view import progress.");
    authorize(tenant, Role.ADMIN);
    const slug = new URL(request.url).searchParams.get("event") ?? LOCATION_ENRICHMENT_EVENTS[0];
    if (!/^[a-z0-9-]{3,160}$/.test(slug)) throw new BadRequestError("Invalid event slug");
    return jsonOk(await getLocationProgress(slug));
  } catch (error) {
    return jsonError(error);
  }
}
