"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Loader2, X } from "lucide-react";

import { CompanyPeopleTable } from "@/components/crm/company-people-table";
import type { CompanyContactView } from "@/lib/companies/company-contacts";
import { exhibitorProfileHref } from "@/lib/people/company-people-link";

/**
 * /app/people?exhibitorId=… — every contact of one company, reached from the
 * company's People tab "View more". Same table, columns and masked-email
 * reveal as the tab: the rows come from the same /api/exhibitors/[id]
 * response, which masks emails per viewer server-side, so this view can never
 * show an address the tab would hide.
 *
 * The pill's × returns to the unfiltered People explorer.
 */

type ProfileResponse = {
    exhibitor?: { id: string; name: string };
    contacts?: CompanyContactView[] | null;
    contactIconsAlways?: boolean;
    error?: string;
};

type State =
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; id: string; name: string; contacts: CompanyContactView[]; alwaysShowIcons: boolean };

export function CompanyPeopleView({ exhibitorId, companyName }: { exhibitorId: string; companyName: string | null }) {
    const router = useRouter();
    const [state, setState] = useState<State>({ status: "loading" });

    useEffect(() => {
        const controller = new AbortController();
        setState({ status: "loading" });
        fetch(`/api/exhibitors/${encodeURIComponent(exhibitorId)}`, { signal: controller.signal, cache: "no-store" })
            .then(async (res) => {
                const body = (await res.json().catch(() => null)) as ProfileResponse | null;
                if (!res.ok || !body?.exhibitor) {
                    throw new Error(res.status === 404 ? "This company could not be found." : body?.error ?? "Couldn't load people.");
                }
                setState({
                    status: "ready",
                    id: body.exhibitor.id,
                    name: body.exhibitor.name,
                    contacts: body.contacts ?? [],
                    alwaysShowIcons: !!body.contactIconsAlways,
                });
            })
            .catch((error: Error) => {
                if (error.name !== "AbortError") setState({ status: "error", message: error.message });
            });
        return () => controller.abort();
    }, [exhibitorId]);

    const name = state.status === "ready" ? state.name : companyName ?? "this company";
    const clear = () => router.push("/app/people");

    return (
        <div className="mx-auto max-w-[1600px] space-y-5 pb-10">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[24px] font-bold tracking-tight text-slate-900 dark:text-white">
                        People
                        {state.status === "ready" ? (
                            <span className="text-[12px] font-medium tracking-normal text-slate-500 dark:text-slate-400">
                                {state.contacts.length.toLocaleString()} {state.contacts.length === 1 ? "contact" : "contacts"}
                            </span>
                        ) : null}
                    </h1>
                    <p className="text-[13px] text-slate-900 dark:text-slate-400">Everyone we hold at {name}.</p>
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-2" role="status">
                <span className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 py-1 pl-3 pr-1 text-[12.5px] font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                    <Building2 className="size-3.5" />
                    Showing people at {name}
                    <button
                        type="button"
                        onClick={clear}
                        aria-label={`Clear filter: show all people instead of only ${name}`}
                        title="Clear filter"
                        className="inline-flex size-5 items-center justify-center rounded-full hover:bg-indigo-100 dark:hover:bg-indigo-500/20"
                    >
                        <X className="size-3.5" />
                    </button>
                </span>
            </div>

            {state.status === "loading" ? (
                <div className="flex items-center justify-center gap-2 rounded-[12px] border border-slate-200 bg-white py-16 text-[13px] text-slate-500 dark:border-[#22304A] dark:bg-[#111B2E] dark:text-slate-400">
                    <Loader2 className="size-4 animate-spin" /> Loading people…
                </div>
            ) : state.status === "error" ? (
                <EmptyState title="Couldn't load people" hint={state.message} onClear={clear} />
            ) : state.contacts.length === 0 ? (
                <EmptyState title="No people yet" hint={`No contacts are stored for ${state.name}.`} onClear={clear} />
            ) : (
                <CompanyPeopleTable
                    contacts={state.contacts}
                    alwaysShowIcons={state.alwaysShowIcons}
                    exhibitorId={exhibitorId}
                    // The id the server confirmed, not the one in the URL, so the
                    // link only exists for a company that loaded.
                    companyHref={exhibitorProfileHref(state.id, state.name)}
                />
            )}
        </div>
    );
}

function EmptyState({ title, hint, onClear }: { title: string; hint: string; onClear: () => void }) {
    return (
        <div className="rounded-[12px] border border-slate-200 bg-white px-6 py-14 text-center dark:border-[#22304A] dark:bg-[#111B2E]">
            <p className="text-[14px] font-semibold text-slate-900 dark:text-white">{title}</p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400">{hint}</p>
            <button
                type="button"
                onClick={onClear}
                className="mt-4 text-[12.5px] font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
            >
                View all people
            </button>
        </div>
    );
}
