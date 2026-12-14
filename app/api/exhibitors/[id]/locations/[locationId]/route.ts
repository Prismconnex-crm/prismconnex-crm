import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getSessionPayload } from "@/lib/auth/session";
import { resolveTenant } from "@/lib/auth/tenant";
import { authorize, Role } from "@/lib/rbac/authorize";
import { NotFoundError, UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { toLocationDto } from "@/lib/exhibitors/location-service";
import { LOCATION_STATUSES, OFFICE_TYPES } from "@/lib/exhibitors/locations";

export const dynamic = "force-dynamic";

async function findLocation(exhibitorId: string, locationId: string) {
  const row = await prisma.exhibitorLocation.findFirst({ where: { id: locationId, exhibitorId } });
  if (!row) throw new NotFoundError("Location not found");
  return row;
}

/** One office location. Signed-in users. */
export async function GET(_request: Request, { params }: { params: { id: string; locationId: string } }) {
  try {
    if (!(await getSessionPayload())) throw new UnauthorizedError("Sign in to view exhibitors.");
    return jsonOk(toLocationDto(await findLocation(params.id, params.locationId)));
  } catch (error) {
    return jsonError(error);
  }
}

const text = z.string().trim().max(300).nullable().optional();
const patchSchema = z
  .object({
    officeName: text,
    officeType: z.enum(OFFICE_TYPES).optional(),
    region: text,
    state: text,
    city: text,
    country: text,
    streetAddress: text,
    addressLine2: text,
    postalCode: text,
    verificationStatus: z.enum(LOCATION_STATUSES).optional(),
    /** Why the reviewer changed it — appended to the evidence trail. */
    reviewNote: z.string().trim().min(3).max(500),
  })
  .strict();

/**
 * Manual review of one location (ADMIN only). Fields stay what a reviewer
 * confirmed; the note is appended to the evidence so the change is auditable.
 */
export async function PATCH(request: Request, { params }: { params: { id: string; locationId: string } }) {
  try {
    const tenant = await resolveTenant();
    if (!tenant) throw new UnauthorizedError("Sign in to edit locations.");
    authorize(tenant, Role.ADMIN);
    const body = validateBody(patchSchema, await request.json().catch(() => null));
    const existing = await findLocation(params.id, params.locationId);
    const { reviewNote, ...fields } = body;
    const updated = await prisma.exhibitorLocation.update({
      where: { id: existing.id },
      data: {
        ...fields,
        evidence: [...existing.evidence, `review ${new Date().toISOString()} by ${tenant.email}: ${reviewNote}`],
      },
    });
    return jsonOk(toLocationDto(updated));
  } catch (error) {
    return jsonError(error);
  }
}
