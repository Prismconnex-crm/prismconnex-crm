import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { CreateContactListSchema } from "@/models/contact-list";
import { ContactListService } from "@/services/contact-list.service";
import { explainContactListError } from "@/lib/contact-lists/errors";

export const dynamic = "force-dynamic";

/** Creates a contact list: `{ name }` → the list. 409 when the name is taken. */
export async function POST(request: Request) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) throw new UnauthorizedError();
        const input = validateBody(CreateContactListSchema, await request.json().catch(() => null));
        return jsonOk(await new ContactListService(tenant).create(input), 201);
    } catch (error) {
        return jsonError(explainContactListError(error));
    }
}
