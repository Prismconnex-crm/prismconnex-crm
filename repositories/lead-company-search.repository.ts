import { prisma } from "@/lib/db/prisma";
import { buildCompanySearchSql, type CompanySearchRow } from "@/lib/leads/company-search";

export type StoredContactRow = {
    id: string;
    companyId: string;
    fullName: string;
    jobTitle: string | null;
    email: string | null;
    phone: string | null;
};

export type ExistingLeadRow = {
    id: string;
    fullName: string | null;
    email: string | null;
    companyKey: string | null;
};

/** Contacts shown per company in the dropdown. */
const CONTACTS_PER_COMPANY = 10;

/**
 * Reads for the Leads page company search. The Companies dataset
 * ("DiscoveryCompany", "CompanyContact") is shared reference data, exactly as
 * /api/companies and /api/people/enrich serve it; only the "Lead" reads are
 * workspace data, and every one of them is scoped by workspaceId.
 */
export class LeadCompanySearchRepository {
    static async searchCompanies(q: string, limit: number, offset: number): Promise<CompanySearchRow[]> {
        const { sql, params } = buildCompanySearchSql(q, limit, offset);
        return prisma.$queryRawUnsafe<CompanySearchRow[]>(sql, ...params);
    }

    static async contactsFor(companyIds: string[]): Promise<StoredContactRow[]> {
        if (companyIds.length === 0) return [];
        return prisma.$queryRawUnsafe<StoredContactRow[]>(
            `SELECT id, "companyId", "fullName", "jobTitle", email, phone
               FROM (SELECT *, row_number() OVER (PARTITION BY "companyId" ORDER BY "fullName") AS n
                       FROM "CompanyContact" WHERE "companyId" = ANY($1::text[])) ranked
              WHERE n <= ${CONTACTS_PER_COMPANY}
              ORDER BY "companyId", "fullName"`,
            companyIds
        );
    }

    /** Leads of this workspace at any of these companies, or with any of these emails. */
    static async existingLeads(workspaceId: string, companyKeys: string[], emails: string[]): Promise<ExistingLeadRow[]> {
        if (companyKeys.length === 0 && emails.length === 0) return [];
        return prisma.$queryRawUnsafe<ExistingLeadRow[]>(
            `SELECT id, "fullName", email, lower(btrim("companyName")) AS "companyKey"
               FROM "Lead"
              WHERE "workspaceId" = $1
                AND (lower(btrim("companyName")) = ANY($2::text[]) OR lower(btrim(email)) = ANY($3::text[]))
              ORDER BY "createdAt" DESC
              LIMIT 500`,
            workspaceId,
            companyKeys,
            emails
        );
    }
}
