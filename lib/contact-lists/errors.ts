import { ApiError } from "@/lib/http/errors";

/**
 * Prisma P2021 ("table does not exist") on a contact-list table means the
 * 20261210120000_contact_lists migration has not been applied to this
 * database. jsonError would answer a bare "Internal Server Error", which is
 * what hid the cause in the People tab's list picker; this names it instead.
 * Every other error passes through unchanged.
 */
export function explainContactListError(error: unknown): unknown {
    const e = error as { code?: string; meta?: { table?: string; modelName?: string }; message?: string } | null;
    if (e?.code !== "P2021") return error;
    const where = `${e.meta?.table ?? ""} ${e.meta?.modelName ?? ""} ${e.message ?? ""}`;
    if (!/ContactList/.test(where)) return error;
    return new ApiError(
        "Contact lists aren't set up on this database yet: apply the 20261210120000_contact_lists migration (npx prisma migrate deploy).",
        503,
        { code: "CONTACT_LISTS_NOT_MIGRATED" }
    );
}
