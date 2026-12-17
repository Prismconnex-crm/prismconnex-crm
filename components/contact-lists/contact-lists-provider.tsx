"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { readJsonResponse, type ApiErrorBody } from "@/lib/http/read-json";
import type {
    ContactListDTO,
    ContactListLookupDTO,
    SetContactListsDTO,
    SetContactListsInput,
} from "@/models/contact-list";

/**
 * List state for one People table: the workspace's lists, which of them hold
 * each visible contact, and the actions behind the "Add to list" picker. One
 * lookup per table (not per row); a save or a new list updates every row.
 * The server enforces permissions and uniqueness; this only mirrors them.
 */

type Phase = "loading" | "ready" | "error";

type ContactListsValue = {
    phase: Phase;
    /** The server's own message when the lookup failed — shown, never swallowed. */
    error: string | null;
    lists: ContactListDTO[];
    memberships: Record<string, string[]>;
    canEdit: boolean;
    reload: () => Promise<void>;
    /** Creates a list; throws an Error with the server's message (e.g. a taken name). */
    createList: (name: string) => Promise<ContactListDTO>;
    /** Sets a contact's lists to exactly `listIds`; throws on failure. */
    saveContactLists: (input: SetContactListsInput) => Promise<SetContactListsDTO>;
};

const ContactListsContext = createContext<ContactListsValue | null>(null);

export function useContactLists() {
    return useContext(ContactListsContext);
}

async function request<T>(url: string, method: string, body: unknown): Promise<T> {
    const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
    });
    const data = await readJsonResponse<T & ApiErrorBody>(res);
    if (!res.ok) throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
    return data as T;
}

export function ContactListsProvider({ contactKeys, children }: { contactKeys: string[]; children: React.ReactNode }) {
    const [phase, setPhase] = useState<Phase>("loading");
    const [error, setError] = useState<string | null>(null);
    const [lists, setLists] = useState<ContactListDTO[]>([]);
    const [memberships, setMemberships] = useState<Record<string, string[]>>({});
    const [canEdit, setCanEdit] = useState(false);
    const sequence = useRef(0);
    // A stable dependency: the same keys in a new array must not refetch.
    const keysSignature = useMemo(() => Array.from(new Set(contactKeys)).sort().join(","), [contactKeys]);

    const reload = useCallback(async () => {
        const id = ++sequence.current;
        setPhase("loading");
        try {
            const keys = keysSignature ? keysSignature.split(",") : [];
            const data = await request<ContactListLookupDTO>("/api/contact-lists/lookup", "POST", { contactKeys: keys });
            if (id !== sequence.current) return;
            setLists(data.lists);
            setMemberships(data.memberships);
            setCanEdit(data.canEdit);
            setError(null);
            setPhase("ready");
        } catch (caught) {
            if (id !== sequence.current) return;
            const message = caught instanceof Error ? caught.message : "Couldn't load lists.";
            console.error("[contact-lists] lookup failed:", message);
            setError(message);
            setPhase("error");
        }
    }, [keysSignature]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const createList = useCallback(async (name: string) => {
        const list = await request<ContactListDTO>("/api/contact-lists", "POST", { name });
        setLists((current) => [list, ...current.filter((item) => item.id !== list.id)]);
        return list;
    }, []);

    const saveContactLists = useCallback(async (input: SetContactListsInput) => {
        const result = await request<SetContactListsDTO>("/api/contact-lists/memberships", "PUT", input);
        setMemberships((current) => ({ ...current, [result.contactKey]: result.listIds }));
        setLists(result.lists);
        return result;
    }, []);

    const value = useMemo(
        () => ({ phase, error, lists, memberships, canEdit, reload, createList, saveContactLists }),
        [phase, error, lists, memberships, canEdit, reload, createList, saveContactLists]
    );

    return <ContactListsContext.Provider value={value}>{children}</ContactListsContext.Provider>;
}
