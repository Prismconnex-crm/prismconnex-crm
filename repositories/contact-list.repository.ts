import { prisma } from "@/lib/db/prisma";

/**
 * Data access for contact lists. Every query is scoped by `workspaceId`, which
 * always comes from resolveTenant() — never from the request.
 */

const LIST_SELECT = {
    id: true,
    name: true,
    createdAt: true,
    _count: { select: { members: true } },
} as const;

export type ContactListRow = {
    id: string;
    name: string;
    createdAt: Date;
    _count: { members: number };
};

export type MemberSnapshot = {
    contactKey: string;
    fullName: string;
    company: string | null;
    jobTitle: string | null;
    exhibitorId: string | null;
};

export class ContactListRepository {
    static async listForWorkspace(workspaceId: string): Promise<ContactListRow[]> {
        return prisma.contactList.findMany({
            where: { workspaceId },
            select: LIST_SELECT,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
    }

    static async membershipsFor(workspaceId: string, contactKeys: string[]) {
        if (contactKeys.length === 0) return [];
        return prisma.contactListMember.findMany({
            where: { workspaceId, contactKey: { in: contactKeys } },
            select: { contactKey: true, listId: true },
        });
    }

    static async findByNameKey(workspaceId: string, nameKey: string): Promise<ContactListRow | null> {
        return prisma.contactList.findUnique({
            where: { workspaceId_nameKey: { workspaceId, nameKey } },
            select: LIST_SELECT,
        });
    }

    static async create(data: { workspaceId: string; name: string; nameKey: string; createdById: string }): Promise<ContactListRow> {
        return prisma.contactList.create({ data, select: LIST_SELECT });
    }

    /** Ids among `listIds` that are lists of this workspace. */
    static async ownedListIds(workspaceId: string, listIds: string[]): Promise<Set<string>> {
        if (listIds.length === 0) return new Set();
        const rows = await prisma.contactList.findMany({
            where: { workspaceId, id: { in: listIds } },
            select: { id: true },
        });
        return new Set(rows.map((row) => row.id));
    }

    /**
     * Makes the contact a member of exactly `listIds`, in one transaction.
     * `skipDuplicates` plus the (listId, contactKey) unique index mean a
     * double-click or two tabs can never create a duplicate membership.
     */
    static async setMemberships(params: {
        workspaceId: string;
        addedById: string;
        contact: MemberSnapshot;
        listIds: string[];
    }): Promise<{ added: number; removed: number }> {
        const { workspaceId, addedById, contact, listIds } = params;
        return prisma.$transaction(async (tx) => {
            const removed = await tx.contactListMember.deleteMany({
                where: { workspaceId, contactKey: contact.contactKey, listId: { notIn: listIds } },
            });
            const added = listIds.length
                ? await tx.contactListMember.createMany({
                      data: listIds.map((listId) => ({ workspaceId, listId, addedById, ...contact })),
                      skipDuplicates: true,
                  })
                : { count: 0 };
            return { added: added.count, removed: removed.count };
        });
    }
}
