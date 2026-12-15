import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

const PERSON_SELECT = { select: { id: true, name: true, email: true } } as const;

/** What every lead read returns: the lead plus its owner and any deal. */
const LEAD_INCLUDE = {
    owner: PERSON_SELECT,
    deal: { select: { id: true, name: true } },
} satisfies Prisma.LeadInclude;

/** Newest first; the timeline shows the most recent notes. */
const NOTES_LIMIT = 100;

export type LeadRow = Prisma.LeadGetPayload<{ include: typeof LEAD_INCLUDE }>;

export type LeadListFilter = {
    q?: string;
    status?: string;
    /** undefined = any owner, null = unassigned, string = that CRM User.id */
    ownerId?: string | null;
    cursor?: string;
    /** Rows to fetch — the service asks for one more than a page. */
    take: number;
};

type LeadWriteData = {
    fullName?: string;
    email?: string | null;
    phone?: string | null;
    jobTitle?: string | null;
    companyName?: string | null;
    companyId?: string | null;
    source?: string;
    status?: string;
    score?: number;
    ownerId?: string | null;
    nextFollowUpAt?: Date | null;
};

/**
 * Every read is scoped by workspaceId. Writes by id are only ever reached
 * after LeadService has loaded the lead through findById for the caller's
 * workspace, which is what makes them tenant-safe.
 */
export class LeadRepository {
    static async list(workspaceId: string, filter: LeadListFilter) {
        const where: Prisma.LeadWhereInput = { workspaceId };

        if (filter.status) where.status = filter.status;
        if (filter.ownerId !== undefined) where.ownerId = filter.ownerId;
        if (filter.q) {
            where.OR = [
                { fullName: { contains: filter.q, mode: "insensitive" } },
                { email: { contains: filter.q, mode: "insensitive" } },
                { companyName: { contains: filter.q, mode: "insensitive" } },
            ];
        }

        return prisma.lead.findMany({
            where,
            include: LEAD_INCLUDE,
            // id breaks createdAt ties so the cursor never skips or repeats a row.
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: filter.take,
            ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
        });
    }

    /** Counts per status across the whole workspace, unaffected by filters. */
    static async stats(workspaceId: string) {
        return prisma.lead.groupBy({
            by: ["status"],
            where: { workspaceId },
            _count: { _all: true },
        });
    }

    static async findById(workspaceId: string, id: string) {
        return prisma.lead.findFirst({
            where: { id, workspaceId },
            include: {
                ...LEAD_INCLUDE,
                notes: {
                    include: { author: PERSON_SELECT },
                    orderBy: { createdAt: "desc" },
                    take: NOTES_LIMIT,
                },
            },
        });
    }

    /** `id` is normally generated; a caller-chosen id makes an import idempotent (see crm-workflow.service). */
    static async create(workspaceId: string, data: LeadWriteData & { fullName: string; source: string }, id?: string) {
        return prisma.lead.create({
            data: { ...(id ? { id } : {}), workspaceId, ...data },
            include: LEAD_INCLUDE,
        });
    }

    static async update(id: string, data: LeadWriteData) {
        return prisma.lead.update({
            where: { id },
            data,
            include: LEAD_INCLUDE,
        });
    }

    static async remove(id: string) {
        await prisma.lead.delete({ where: { id } });
    }

    /**
     * An existing lead for the same person: the same email, or the same name
     * at the same company (both case-insensitive). Different people at one
     * company are not duplicates.
     */
    static async findDuplicate(workspaceId: string, person: { fullName: string; email?: string | null; companyName?: string | null }) {
        const or: Prisma.LeadWhereInput[] = [];
        if (person.email) or.push({ email: { equals: person.email.trim(), mode: "insensitive" } });
        if (person.companyName) {
            or.push({
                fullName: { equals: person.fullName.trim(), mode: "insensitive" },
                companyName: { equals: person.companyName.trim(), mode: "insensitive" },
            });
        }
        if (or.length === 0) return null;
        return prisma.lead.findFirst({
            where: { workspaceId, OR: or },
            select: { id: true, fullName: true, email: true, companyName: true },
        });
    }

    static async companyInWorkspace(workspaceId: string, companyId: string) {
        const company = await prisma.company.findFirst({
            where: { id: companyId, workspaceId },
            select: { id: true },
        });
        return Boolean(company);
    }

    static async createNote(data: { workspaceId: string; leadId: string; authorId: string; body: string }) {
        return prisma.leadNote.create({
            data,
            include: { author: PERSON_SELECT },
        });
    }
}
