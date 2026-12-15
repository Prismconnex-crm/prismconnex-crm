import { LeadCompanySearchRepository } from "@/repositories/lead-company-search.repository";
import {
    describeMatch,
    displayCompanyName,
    formatIndustry,
    formatLocation,
    normalizeKey,
} from "@/lib/leads/company-search";
import type { LeadCompanyResultDTO, LeadCompanySearchDTO, LeadCompanySearchQuery, LeadPersonRef } from "@/models/lead";
import type { TenantContext } from "@/lib/auth/tenant";
import { authorize, Role } from "@/lib/rbac/authorize";

const blank = (value: string | null | undefined) => (value && value.trim() ? value.trim() : null);

/**
 * Searches every company in the Companies module for the Leads page, and marks
 * the companies and contact people that are already leads in this workspace.
 * Any workspace member may search (VIEWER+); creating the lead is still
 * LeadService.create, which requires SALES_REP.
 */
export class LeadCompanySearchService {
    constructor(private tenant: TenantContext) { }

    async search(query: LeadCompanySearchQuery): Promise<LeadCompanySearchDTO> {
        authorize(this.tenant, Role.VIEWER);

        const rows = await LeadCompanySearchRepository.searchCompanies(query.q, query.limit, query.offset);
        const page = rows.slice(0, query.limit);
        const contacts = await LeadCompanySearchRepository.contactsFor(page.map((row) => row.id));

        const names = new Map(page.map((row) => [row.id, displayCompanyName(row)]));
        const unique = (values: string[]) => values.filter((value, index) => value && values.indexOf(value) === index);
        const companyKeys = unique(Array.from(names.values()).map(normalizeKey));
        const emails = unique(contacts.map((contact) => normalizeKey(contact.email)));
        const leads = await LeadCompanySearchRepository.existingLeads(this.tenant.workspaceId, companyKeys, emails);

        const ref = (lead: { id: string; fullName: string | null }): LeadPersonRef => ({ id: lead.id, name: lead.fullName ?? "Unnamed lead" });
        const leadsByCompany = new Map<string, LeadPersonRef[]>();
        const leadByEmail = new Map<string, LeadPersonRef>();
        const leadByCompanyAndName = new Map<string, LeadPersonRef>();
        for (const lead of leads) {
            const companyKey = normalizeKey(lead.companyKey);
            if (companyKey) {
                leadsByCompany.set(companyKey, [...(leadsByCompany.get(companyKey) ?? []), ref(lead)]);
                leadByCompanyAndName.set(`${companyKey}|${normalizeKey(lead.fullName)}`, ref(lead));
            }
            const email = normalizeKey(lead.email);
            if (email && !leadByEmail.has(email)) leadByEmail.set(email, ref(lead));
        }

        const items: LeadCompanyResultDTO[] = page.map((row) => {
            const name = names.get(row.id)!;
            const companyKey = normalizeKey(name);
            return {
                id: row.id,
                name,
                domain: blank(row.domain),
                website: blank(row.website),
                industry: formatIndustry(row.category),
                location: formatLocation(row),
                email: blank(row.email),
                phone: blank(row.phone),
                matchedOn: describeMatch(row, query.q),
                contacts: contacts
                    .filter((contact) => contact.companyId === row.id)
                    .map((contact) => ({
                        id: contact.id,
                        fullName: contact.fullName,
                        jobTitle: blank(contact.jobTitle),
                        email: blank(contact.email),
                        phone: blank(contact.phone),
                        existingLead:
                            leadByCompanyAndName.get(`${companyKey}|${normalizeKey(contact.fullName)}`) ??
                            (contact.email ? leadByEmail.get(normalizeKey(contact.email)) ?? null : null),
                    })),
                existingLeads: leadsByCompany.get(companyKey) ?? [],
            };
        });

        return { items, hasMore: rows.length > query.limit };
    }
}
