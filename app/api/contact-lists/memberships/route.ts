import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { SetContactListsSchema } from "@/models/contact-list";
import { ContactListService } from "@/services/contact-list.service";
import { explainContactListError } from "@/lib/contact-lists/errors";

export const dynamic = "force-dynamic";

/** Sets one contact's lists to exactly `listIds`: `{ contact, listIds }`. */
export async function PUT(request: Request) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const input = validateBody(SetContactListsSchema, await request.json().catch(() => null));
        return jsonOk(await new ContactListService(tenant).setContactLists(input));
    } catch (error) {
        return jsonError(explainContactListError(error));
    }
}
