"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Check, ListPlus, Loader2, Plus, Search } from "lucide-react";

import { cn } from "@/lib/utils";
import type { CompanyContactView } from "@/lib/companies/company-contacts";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toaster";
import { useContactLists } from "./contact-lists-provider";
import { filterLists, hasListNamed, saveMessage, selectionChanged, summarizeLists } from "./list-logic";

/**
 * The People table's Lists cell: a list-plus button (same 36px box as the
 * LinkedIn buttons) that opens an "Add to list" picker, and a compact tag for
 * the contact's lists — the first name, then "+N" — so the column never widens.
 */

/** Matches ICON_BUTTON in company-people-table.tsx so the row reads as one set. */
const ICON_BUTTON =
    "inline-flex size-9 shrink-0 items-center justify-center rounded-[8px] border border-slate-200 bg-white text-slate-600 transition-colors dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-300";

const TAG =
    "inline-flex h-6 items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 text-[11px] font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300";

function Tip({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <TooltipPrimitive.Root delayDuration={250}>
            <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
            <TooltipPrimitive.Portal>
                <TooltipPrimitive.Content
                    side="top"
                    sideOffset={6}
                    className="z-50 rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md dark:bg-slate-100 dark:text-slate-900"
                >
                    {label}
                </TooltipPrimitive.Content>
            </TooltipPrimitive.Portal>
        </TooltipPrimitive.Root>
    );
}

export function ListsCell({ contact, exhibitorId }: { contact: CompanyContactView; exhibitorId?: string | null }) {
    const ctx = useContactLists();
    const key = contact.listKey ?? null;
    const saved = useMemo(() => (key && ctx ? ctx.memberships[key] ?? [] : []), [ctx, key]);
    const summary = summarizeLists(saved, ctx?.lists ?? []);

    const unavailable = !ctx || !key;
    const readOnly = !!ctx && ctx.phase === "ready" && !ctx.canEdit;
    const label = unavailable
        ? `${contact.fullName} can't be added to a list`
        : readOnly
          ? "You don't have permission to change lists"
          : "Add to list";

    return (
        <TooltipPrimitive.Provider>
            <div className="flex items-center gap-2">
                {unavailable || readOnly ? (
                    <Tip label={label}>
                        <span aria-disabled="true" aria-label={label} className={cn(ICON_BUTTON, "cursor-default opacity-60")}>
                            <ListPlus className="size-4" strokeWidth={1.75} />
                        </span>
                    </Tip>
                ) : (
                    <ListPicker contact={contact} contactKey={key} exhibitorId={exhibitorId ?? null} saved={saved} />
                )}
                {summary.first ? (
                    <span className="flex min-w-0 items-center gap-1" title={summary.names.join(", ")}>
                        <span className={cn(TAG, "max-w-[120px] truncate")}>{summary.first}</span>
                        {summary.extra ? (
                            <span className={TAG} aria-label={`and ${summary.extra} more`}>
                                +{summary.extra}
                            </span>
                        ) : null}
                    </span>
                ) : null}
            </div>
        </TooltipPrimitive.Provider>
    );
}

function ListPicker({
    contact,
    contactKey,
    exhibitorId,
    saved,
}: {
    contact: CompanyContactView;
    contactKey: string;
    exhibitorId: string | null;
    saved: string[];
}) {
    const ctx = useContactLists()!;
    const { toast } = useToast();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [selected, setSelected] = useState<string[]>(saved);
    const [creating, setCreating] = useState(false);
    const [newName, setNewName] = useState("");
    const [busy, setBusy] = useState<"save" | "create" | null>(null);
    const newNameRef = useRef<HTMLInputElement>(null);

    // Every opening starts from what is saved.
    useEffect(() => {
        if (!open) return;
        setSelected(saved);
        setQuery("");
        setCreating(false);
        setNewName("");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useEffect(() => {
        if (creating) newNameRef.current?.focus();
    }, [creating]);

    const visible = filterLists(ctx.lists, query);
    const dirty = selectionChanged(saved, selected);

    const toggle = (id: string, checked: boolean) =>
        setSelected((current) => (checked ? [...current.filter((x) => x !== id), id] : current.filter((x) => x !== id)));

    const startCreate = () => {
        setNewName(query.trim());
        setCreating(true);
    };

    const create = async () => {
        const name = newName.trim();
        if (!name || busy) return;
        if (hasListNamed(ctx.lists, name)) {
            toast({ kind: "error", title: "List already exists", description: `A list named “${name}” already exists.` });
            return;
        }
        setBusy("create");
        try {
            const list = await ctx.createList(name);
            // Ticked, not saved: Save confirms the contact's membership.
            setSelected((current) => [...current, list.id]);
            setCreating(false);
            setNewName("");
            setQuery("");
            toast({ kind: "success", title: "List created", description: `“${list.name}” is ready. Save to add ${contact.fullName}.` });
        } catch (error) {
            toast({ kind: "error", title: "Couldn't create list", description: error instanceof Error ? error.message : undefined });
        } finally {
            setBusy(null);
        }
    };

    const save = async () => {
        if (busy || !dirty) return;
        setBusy("save");
        try {
            const result = await ctx.saveContactLists({
                contact: {
                    contactKey,
                    fullName: contact.fullName,
                    company: contact.company ?? null,
                    jobTitle: contact.jobTitle ?? null,
                    exhibitorId,
                },
                listIds: selected,
            });
            toast({ kind: "success", title: "Lists updated", description: saveMessage(contact.fullName, result.added, result.removed) });
            setOpen(false);
        } catch (error) {
            toast({ kind: "error", title: "Couldn't update lists", description: error instanceof Error ? error.message : undefined });
        } finally {
            setBusy(null);
        }
    };

    return (
        <Popover open={open} onOpenChange={(next) => (busy ? undefined : setOpen(next))}>
            <Tip label="Add to list">
                <PopoverTrigger asChild>
                    <button
                        type="button"
                        aria-label={`Add ${contact.fullName} to a list`}
                        className={cn(
                            ICON_BUTTON,
                            "cursor-pointer hover:border-indigo-300 hover:text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 dark:hover:border-indigo-500/40 dark:hover:text-indigo-300",
                            open && "border-indigo-300 text-indigo-600 dark:border-indigo-500/40 dark:text-indigo-300"
                        )}
                    >
                        <ListPlus className="size-4" strokeWidth={1.75} />
                    </button>
                </PopoverTrigger>
            </Tip>
            <PopoverContent
                align="end"
                className="w-[280px] overflow-hidden rounded-[12px] border-slate-200 bg-white p-0 shadow-xl dark:border-[#22304A] dark:bg-[#111B2E]"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="border-b border-slate-200 px-3 py-2.5 dark:border-[#22304A]">
                    <p className="text-[12px] font-semibold text-slate-900 dark:text-white">Add to list</p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{contact.fullName}</p>
                </div>

                {creating ? (
                    <form
                        className="space-y-2 p-3"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void create();
                        }}
                    >
                        <label htmlFor={`new-list-${contactKey}`} className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            New list name
                        </label>
                        <input
                            id={`new-list-${contactKey}`}
                            ref={newNameRef}
                            value={newName}
                            maxLength={80}
                            onChange={(event) => setNewName(event.target.value)}
                            placeholder="e.g. BETT 2027 follow-ups"
                            className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500/50 focus:outline-none dark:border-[#22304A] dark:bg-[#0B1220] dark:text-white"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setCreating(false)}
                                className="h-7 rounded-md px-2.5 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5"
                            >
                                Back
                            </button>
                            <button
                                type="submit"
                                disabled={!newName.trim() || busy === "create"}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-indigo-600 px-3 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
                            >
                                {busy === "create" ? <Loader2 className="size-3 animate-spin" /> : null}
                                Create
                            </button>
                        </div>
                    </form>
                ) : (
                    <>
                        <div className="p-2">
                            <div className="relative">
                                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                                <input
                                    type="search"
                                    value={query}
                                    onChange={(event) => setQuery(event.target.value)}
                                    placeholder="Search lists..."
                                    aria-label="Search lists"
                                    className="h-8 w-full rounded-md border border-slate-200 bg-white pl-8 pr-2.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500/50 focus:outline-none dark:border-[#22304A] dark:bg-[#0B1220] dark:text-white"
                                />
                            </div>
                        </div>

                        <div className="max-h-[220px] overflow-y-auto px-1 pb-1" role="group" aria-label="Lists">
                            {ctx.phase === "loading" ? (
                                <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-slate-500 dark:text-slate-400">
                                    <Loader2 className="size-3.5 animate-spin" /> Loading lists...
                                </div>
                            ) : ctx.phase === "error" ? (
                                <div className="flex flex-col items-center gap-1.5 py-5 text-center">
                                    <p className="text-[12px] text-slate-600 dark:text-slate-300">Couldn&apos;t load lists.</p>
                                    {ctx.error ? (
                                        <p className="px-2 text-[11px] text-rose-600 dark:text-rose-400">{ctx.error}</p>
                                    ) : null}
                                    <button
                                        type="button"
                                        onClick={() => void ctx.reload()}
                                        className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                                    >
                                        Try again
                                    </button>
                                </div>
                            ) : visible.length === 0 ? (
                                <p className="px-2 py-5 text-center text-[12px] text-slate-500 dark:text-slate-400">
                                    {ctx.lists.length === 0 ? "No lists found" : "No lists match your search."}
                                </p>
                            ) : (
                                visible.map((list) => {
                                    const checked = selected.includes(list.id);
                                    const id = `list-${contactKey}-${list.id}`;
                                    return (
                                        <label
                                            key={list.id}
                                            htmlFor={id}
                                            className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-slate-50 dark:hover:bg-[#16233A]"
                                        >
                                            <CheckboxPrimitive.Root
                                                id={id}
                                                checked={checked}
                                                onCheckedChange={(value) => toggle(list.id, value === true)}
                                                className="flex size-4 shrink-0 items-center justify-center rounded border border-slate-300 bg-white data-[state=checked]:border-indigo-600 data-[state=checked]:bg-indigo-600 dark:border-[#33415C] dark:bg-[#0B1220] dark:data-[state=checked]:border-indigo-500 dark:data-[state=checked]:bg-indigo-500"
                                            >
                                                <CheckboxPrimitive.Indicator>
                                                    <Check className="size-3 text-white" strokeWidth={3} />
                                                </CheckboxPrimitive.Indicator>
                                            </CheckboxPrimitive.Root>
                                            <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-800 dark:text-slate-100">
                                                {list.name}
                                            </span>
                                            <span className="shrink-0 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                                                {list.memberCount}
                                            </span>
                                        </label>
                                    );
                                })
                            )}
                        </div>

                        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-2 py-2 dark:border-[#22304A]">
                            <button
                                type="button"
                                onClick={startCreate}
                                disabled={ctx.phase !== "ready"}
                                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-semibold text-indigo-600 transition-colors hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-300 dark:hover:bg-indigo-500/10"
                            >
                                <Plus className="size-3.5" /> Create new list
                            </button>
                            <button
                                type="button"
                                onClick={() => void save()}
                                disabled={!dirty || busy === "save"}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-indigo-600 px-3 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
                            >
                                {busy === "save" ? <Loader2 className="size-3 animate-spin" /> : null}
                                Save
                            </button>
                        </div>
                    </>
                )}
            </PopoverContent>
        </Popover>
    );
}
