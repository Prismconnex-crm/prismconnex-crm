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

export function readCompanyPeopleFilter(
    params: Pick<URLSearchParams, "get"> | null | undefined
): { exhibitorId: string; companyName: string | null } | null {
    const exhibitorId = params?.get(COMPANY_PEOPLE_PARAM)?.trim();
    if (!exhibitorId || exhibitorId.length > 100) return null;
    return { exhibitorId, companyName: params?.get(NAME_PARAM)?.trim() || null };
}
