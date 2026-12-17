import type { ContactListDTO } from "@/models/contact-list";

/**
 * Pure rules for the People table's Lists column, kept out of the components
 * so they are node-tested (the repo has no DOM test environment).
 */

/** The tag beside the icon: the first list's name and a "+N" for the rest. */
export function summarizeLists(listIds: readonly string[], lists: readonly ContactListDTO[]) {
    // Lists come newest first; the tag follows that order. A membership whose
    // list no longer exists is simply not shown.
    const names = lists.filter((list) => listIds.includes(list.id)).map((list) => list.name);
    return { first: names[0] ?? null, extra: Math.max(names.length - 1, 0), names };
}

/** Case-insensitive substring search over list names. */
export function filterLists(lists: readonly ContactListDTO[], query: string): ContactListDTO[] {
    const q = query.trim().toLowerCase();
    return q ? lists.filter((list) => list.name.toLowerCase().includes(q)) : [...lists];
}

/** Whether a list with this name exists already (names are unique case-insensitively). */
export function hasListNamed(lists: readonly ContactListDTO[], name: string): boolean {
    const key = name.trim().replace(/\s+/g, " ").toLowerCase();
    return !!key && lists.some((list) => list.name.trim().replace(/\s+/g, " ").toLowerCase() === key);
}

/** Whether the picker's selection differs from what is saved (enables Save). */
export function selectionChanged(saved: readonly string[], selected: readonly string[]): boolean {
    if (saved.length !== selected.length) return true;
    const set = new Set(saved);
    return selected.some((id) => !set.has(id));
}

/** The toast after a save, from the counts the server reports. */
export function saveMessage(fullName: string, added: number, removed: number): string {
    if (added && removed) return `${fullName}: added to ${added} and removed from ${removed} list${removed === 1 ? "" : "s"}.`;
    if (added) return `${fullName} added to ${added} list${added === 1 ? "" : "s"}.`;
    if (removed) return `${fullName} removed from ${removed} list${removed === 1 ? "" : "s"}.`;
    return `No changes for ${fullName}.`;
}
