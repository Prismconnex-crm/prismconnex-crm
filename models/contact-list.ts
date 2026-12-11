import { z } from "zod";

/**
 * Contact lists ("Add to list" on a company's People tab). Wire types and
 * request schemas; see services/contact-list.service.ts.
 */

export const LIST_NAME_MAX = 80;
/** A People page shows at most a few hundred rows; this bounds one lookup. */
export const LOOKUP_MAX_KEYS = 500;

const contactKey = z.string().regex(/^k1\.[A-Za-z0-9_-]{43}$/, "Invalid contact key");

export const CreateContactListSchema = z.object({
    name: z.string().trim().min(1, "Enter a list name").max(LIST_NAME_MAX, `List names are at most ${LIST_NAME_MAX} characters`),
});

export const ContactListLookupSchema = z.object({
    contactKeys: z.array(contactKey).max(LOOKUP_MAX_KEYS).default([]),
});

/**
 * Sets one contact's lists to exactly `listIds`: lists not yet holding the
 * contact gain it, lists not named lose it. The snapshot is what a list keeps
 * about the person — never an email or mobile.
 */
export const SetContactListsSchema = z.object({
    contact: z.object({
        contactKey,
        fullName: z.string().trim().min(1).max(160),
        company: z.string().trim().max(160).nullable().optional(),
        jobTitle: z.string().trim().max(200).nullable().optional(),
        exhibitorId: z.string().trim().max(64).nullable().optional(),
    }),
    listIds: z.array(z.string().min(1).max(64)).max(100),
});

export type CreateContactListInput = z.infer<typeof CreateContactListSchema>;
export type ContactListLookupInput = z.infer<typeof ContactListLookupSchema>;
export type SetContactListsInput = z.infer<typeof SetContactListsSchema>;

export type ContactListDTO = { id: string; name: string; memberCount: number; createdAt: string };

export type ContactListLookupDTO = {
    /** Every list in the workspace, newest first. */
    lists: ContactListDTO[];
    /** contactKey → ids of the lists holding that contact. */
    memberships: Record<string, string[]>;
    /** Whether this member may create lists and change memberships. */
    canEdit: boolean;
};

export type SetContactListsDTO = {
    contactKey: string;
    listIds: string[];
    added: number;
    removed: number;
    lists: ContactListDTO[];
};
