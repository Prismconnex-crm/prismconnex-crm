import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { ContactListLookupSchema } from "@/models/contact-list";
import { ContactListService } from "@/services/contact-list.service";
import { explainContactListError } from "@/lib/contact-lists/errors";

export const dynamic = "force-dynamic";

/**
 * The workspace's lists and which of them hold each given contact:
 * `{ contactKeys }` → `{ lists, memberships, canEdit }`. POST because a page
 * of keys does not fit comfortably in a query string.
 */
export async function POST(request: Request) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const input = validateBody(ContactListLookupSchema, await request.json().catch(() => null));
        return jsonOk(await new ContactListService(tenant).lookup(input), 200, { "Cache-Control": "no-store, private" });
    } catch (error) {
        return jsonError(explainContactListError(error));
    }
}
