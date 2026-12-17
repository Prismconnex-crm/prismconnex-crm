/**
 * Link from a company's People tab to the sidebar People page, filtered to
 * that company. Pure and isomorphic so both ends share one definition.
 *
 * Keyed by the exhibitor id, not the name: `company` is already a discovery
 * filter on /app/people (it filters a different dataset by name), and a name
 * is not unique. `companyName` only lets the filter pill render before the
 * fetch returns; the contacts always come from the id.
 */

/** Contacts shown inline on a company's People tab before "View more". */
export const COMPANY_PEOPLE_PREVIEW = 5;

export const COMPANY_PEOPLE_PARAM = "exhibitorId";
const NAME_PARAM = "companyName";

export function companyPeopleHref(exhibitorId: string, companyName?: string | null): string {
    const params = new URLSearchParams({ [COMPANY_PEOPLE_PARAM]: exhibitorId });
    if (companyName?.trim()) params.set(NAME_PARAM, companyName.trim());
    return `/app/people?${params.toString()}`;
}

/**
 * The exhibitor's own details page — the route a company card or the Companies
 * list opens (/app/companies/<slug>?source=bett&exhibitorId=<id>). The id, not
 * the name, decides which record opens, and an exhibitor row belongs to one
 * event, so the event context comes with it. The slug is cosmetic. Null for an
 * id that could not be a real one, so no broken link is ever rendered.
 */
export function exhibitorProfileHref(exhibitorId: string | null | undefined, companyName?: string | null): string | null {
    const id = exhibitorId?.trim();
    if (!id || id.length > 100 || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
    const slug =
        (companyName ?? "")
            .toLowerCase()
            .normalize("NFKD")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "exhibitor";
    return `/app/companies/${slug}?source=bett&exhibitorId=${encodeURIComponent(id)}`;
}

export function readCompanyPeopleFilter(
    params: Pick<URLSearchParams, "get"> | null | undefined
): { exhibitorId: string; companyName: string | null } | null {
    const exhibitorId = params?.get(COMPANY_PEOPLE_PARAM)?.trim();
    if (!exhibitorId || exhibitorId.length > 100) return null;
    return { exhibitorId, companyName: params?.get(NAME_PARAM)?.trim() || null };
}
