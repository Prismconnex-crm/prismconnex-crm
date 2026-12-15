import { getSessionPayload } from "@/lib/auth/session";
import { NotFoundError, UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { getExhibitorLocations } from "@/lib/exhibitors/location-service";

export const dynamic = "force-dynamic";

/**
 * Office locations for one exhibitor (Other Location tab). Signed-in users,
 * like GET /api/exhibitors/[id] — exhibitor records are shared reference data.
 * For events outside LOCATION_ENRICHMENT_EVENTS it answers eligible: false and
 * no rows; nothing is ever fetched from here.
 */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    if (!(await getSessionPayload())) throw new UnauthorizedError("Sign in to view exhibitors.");
    const result = await getExhibitorLocations(params.id);
    if (!result) throw new NotFoundError("Exhibitor not found");
    return jsonOk(result);
  } catch (error) {
    return jsonError(error);
  }
}
