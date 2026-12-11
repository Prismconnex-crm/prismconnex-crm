import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import type { TenantContext } from "@/lib/auth/tenant";
import { authorize, Role } from "@/lib/rbac/authorize";
import { NotFoundError } from "@/lib/http/errors";
import { loadPeople } from "@/lib/people/data";
import { CreateLeadSchema, type CreateLeadDTO } from "@/models/lead";
import { LeadService } from "@/services/lead.service";

export type WorkflowRecordKind = "person" | "company" | "lead";

/**
 * Turns a record the user picked anywhere in the CRM into a workspace lead
 * that sequences, automations and deals can act on.
 *
 * - `lead`: must already belong to the caller's workspace.
 * - `person` / `company`: resolved on the server from the discovery datasets
 *   (never trusted from the client) and imported as a DISCOVERY lead owned by
 *   the caller.
 *
 * Imports are idempotent without a schema change: the lead's primary key is
 * derived from workspace + kind + source id, so a repeat (or a concurrent
 * double-click) finds the earlier lead instead of creating a duplicate or
 * firing lead.created again.
 */
export async function connectWorkflowRecord(
    tenant: TenantContext,
    kind: WorkflowRecordKind,
    recordId: string
): Promise<{ id: string }> {
    authorize(tenant, Role.SALES_REP);

    if (kind === "lead") {
        const lead = await prisma.lead.findFirst({ where: { workspaceId: tenant.workspaceId, id: recordId } });
        if (!lead) throw new NotFoundError("Lead not found");
        return { id: lead.id };
    }

    const leadId = importLeadId(tenant.workspaceId, kind, recordId);
    const existing = await findLead(tenant.workspaceId, leadId);
    if (existing) return existing;

    // Imported leads are assigned to whoever brought them in.
    const data = { ...(await resolveDiscoveryRecord(kind, recordId)), ownerId: tenant.userId };
    try {
        const created = await new LeadService(tenant).create(data, leadId);
        return { id: created.id };
    } catch (error) {
        // Lost a race with a concurrent import of the same record.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            const raced = await findLead(tenant.workspaceId, leadId);
            if (raced) return raced;
        }
        throw error;
    }
}

export function importLeadId(workspaceId: string, kind: "person" | "company", recordId: string) {
    return `discovery_${workspaceId}_${kind}_${recordId}`;
}

async function findLead(workspaceId: string, id: string) {
    const lead = await prisma.lead.findFirst({ where: { workspaceId, id } });
    return lead ? { id: lead.id } : null;
}

/** Discovery data is not curated: a malformed address is dropped rather than failing the import. */
function validEmail(value: string | null | undefined) {
    const email = value?.trim();
    return email && z.email().safeParse(email).success ? email : null;
}

async function resolveDiscoveryRecord(kind: "person" | "company", recordId: string): Promise<CreateLeadDTO> {
    if (kind === "person") {
        const person = loadPeople().find((p) => p.id === recordId);
        if (!person) throw new NotFoundError("Person not found");
        return CreateLeadSchema.parse({
            fullName: `${person.firstName} ${person.lastName}`.trim(),
            email: validEmail(person.workEmail),
            phone: person.phone,
            jobTitle: person.title || null,
            companyName: person.company || null,
            source: "DISCOVERY",
        });
    }

    const company = await prisma.discoveryCompany.findUnique({ where: { id: recordId } });
    if (!company) throw new NotFoundError("Company not found");
    return CreateLeadSchema.parse({
        fullName: company.name,
        email: validEmail(company.email),
        phone: company.phone || null,
        companyName: company.name,
        source: "DISCOVERY",
    });
}
