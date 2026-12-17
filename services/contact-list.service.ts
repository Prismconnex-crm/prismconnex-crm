import { AuditService } from "@/lib/audit/audit.service";
import type { TenantContext } from "@/lib/auth/tenant";
import { BadRequestError, ConflictError } from "@/lib/http/errors";
import { authorize, hasPermission, Role } from "@/lib/rbac/authorize";
import { ContactListRepository, type ContactListRow } from "@/repositories/contact-list.repository";
import type {
    ContactListDTO,
    ContactListLookupDTO,
    ContactListLookupInput,
    CreateContactListInput,
    SetContactListsDTO,
    SetContactListsInput,
} from "@/models/contact-list";

/**
 * Contact lists for one workspace.
 *
 * Permissions follow leads: every member can see lists and memberships;
 * SALES_REP and above create lists and add or remove contacts.
 */

export function listNameKey(name: string): string {
    return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function toListDTO(row: ContactListRow): ContactListDTO {
    return { id: row.id, name: row.name, memberCount: row._count.members, createdAt: row.createdAt.toISOString() };
}

function isUniqueViolation(error: unknown): boolean {
    return (error as { code?: string } | null)?.code === "P2002";
}

export class ContactListService {
    constructor(private tenant: TenantContext) {}

    /** Every list, plus which of them hold each of `contactKeys`. */
    async lookup(input: ContactListLookupInput): Promise<ContactListLookupDTO> {
        authorize(this.tenant, Role.VIEWER);
        const keys = Array.from(new Set(input.contactKeys));
        const [lists, rows] = await Promise.all([
            ContactListRepository.listForWorkspace(this.tenant.workspaceId),
            ContactListRepository.membershipsFor(this.tenant.workspaceId, keys),
        ]);
        const memberships: Record<string, string[]> = {};
        for (const row of rows) (memberships[row.contactKey] ??= []).push(row.listId);
        return {
            lists: lists.map(toListDTO),
            memberships,
            canEdit: hasPermission(this.tenant.role, Role.SALES_REP),
        };
    }

    async create(input: CreateContactListInput): Promise<ContactListDTO> {
        authorize(this.tenant, Role.SALES_REP);
        const name = input.name.trim().replace(/\s+/g, " ");
        const nameKey = listNameKey(name);
        const taken = () => new ConflictError(`A list named “${name}” already exists.`);

        if (await ContactListRepository.findByNameKey(this.tenant.workspaceId, nameKey)) throw taken();
        let row: ContactListRow;
        try {
            row = await ContactListRepository.create({
                workspaceId: this.tenant.workspaceId,
                name,
                nameKey,
                createdById: this.tenant.userId,
            });
        } catch (error) {
            // A teammate created the same name between the check and the insert.
            if (isUniqueViolation(error)) throw taken();
            throw error;
        }
        await AuditService.log(this.tenant.workspaceId, this.tenant.userId, "CONTACT_LIST", row.id, "CREATE");
        return toListDTO(row);
    }

    /** Sets one contact's lists to exactly `listIds` (adds and removes in one step). */
    async setContactLists(input: SetContactListsInput): Promise<SetContactListsDTO> {
        authorize(this.tenant, Role.SALES_REP);
        const listIds = Array.from(new Set(input.listIds));
        const owned = await ContactListRepository.ownedListIds(this.tenant.workspaceId, listIds);
        if (owned.size !== listIds.length) {
            throw new BadRequestError("One of the selected lists no longer exists. Reload and try again.");
        }

        const { contact } = input;
        const { added, removed } = await ContactListRepository.setMemberships({
            workspaceId: this.tenant.workspaceId,
            addedById: this.tenant.userId,
            listIds,
            contact: {
                contactKey: contact.contactKey,
                fullName: contact.fullName,
                company: contact.company ?? null,
                jobTitle: contact.jobTitle ?? null,
                exhibitorId: contact.exhibitorId ?? null,
            },
        });
        if (added || removed) {
            await AuditService.log(this.tenant.workspaceId, this.tenant.userId, "CONTACT_LIST_MEMBER", contact.contactKey, "UPDATE");
        }
        const lists = await ContactListRepository.listForWorkspace(this.tenant.workspaceId);
        return { contactKey: contact.contactKey, listIds, added, removed, lists: lists.map(toListDTO) };
    }
}
