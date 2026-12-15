"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Building2, Globe, Loader2, Mail, Phone, Plus, UserCheck, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LeadCompanyResultDTO, LeadDTO } from "@/models/lead";
import { websiteHref } from "@/lib/leads/company-search";
import { Skeleton } from "@/components/crm/profile/profile-ui";
import { leadApi } from "./lead-api";
import { CompanyLogo } from "./company-logo";
import { StatusBadge } from "./lead-list";

export const COMPANY_SEARCH_MIN_CHARS = 2;
const DEBOUNCE_MS = 300;
const PAGE_SIZE = 8;

type Phase = "idle" | "loading" | "ready" | "error";

type Props = {
    query: string;
    /** Leads already matching the search (the Master List's current rows). */
    leads: LeadDTO[];
    leadsReady: boolean;
    onSelectLead: (id: string) => void;
    canCreate: boolean;
    onAddCompany: (company: LeadCompanyResultDTO, contactId: string | null) => void;
};

/**
 * The dropdown under the Master List search: matching leads first, then every
 * matching company in the Companies module (server-side, 300 ms debounce,
 * 8 per page). Stale responses are aborted so only the latest query renders.
 */
export function LeadSearchDropdown({ query, leads, leadsReady, onSelectLead, canCreate, onAddCompany }: Props) {
    const q = query.trim();
    const [phase, setPhase] = useState<Phase>("idle");
    const [items, setItems] = useState<LeadCompanyResultDTO[]>([]);
    const [hasMore, setHasMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const controller = useRef<AbortController | null>(null);

    useEffect(() => {
        controller.current?.abort();
        if (q.length < COMPANY_SEARCH_MIN_CHARS) {
            setPhase("idle");
            setItems([]);
            return;
        }
        setPhase("loading");
        const abort = new AbortController();
        controller.current = abort;
        const timer = setTimeout(() => {
            leadApi
                .companySearch(q, { limit: PAGE_SIZE, signal: abort.signal })
                .then((result) => {
                    setItems(result.items);
                    setHasMore(result.hasMore);
                    setError(null);
                    setPhase("ready");
                })
                .catch((caught: unknown) => {
                    if (abort.signal.aborted) return;
                    setError(caught instanceof Error ? caught.message : "Could not search companies.");
                    setPhase("error");
                });
        }, DEBOUNCE_MS);
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [q, attempt]);

    const loadMore = useCallback(async () => {
        setLoadingMore(true);
        try {
            const result = await leadApi.companySearch(q, { limit: PAGE_SIZE, offset: items.length });
            setItems((current) => [...current, ...result.items.filter((item) => !current.some((existing) => existing.id === item.id))]);
            setHasMore(result.hasMore);
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : "Could not load more companies.");
        } finally {
            setLoadingMore(false);
        }
    }, [q, items.length]);

    const leadMatches = leads.slice(0, 3);

    return (
        <div className="max-h-[min(460px,var(--radix-popover-content-available-height,70vh))] overflow-y-auto overscroll-contain py-1 text-left">
            {/* Existing leads */}
            <SectionHeader icon={<UserCheck className="size-3" aria-hidden="true" />} title="Your leads" count={leadsReady ? leads.length : null} hint={leads.length > leadMatches.length ? "All matches are in the list below" : undefined} />
            {!leadsReady ? (
                <div className="px-3 py-1.5"><Skeleton className="h-7 w-full" /></div>
            ) : leadMatches.length === 0 ? (
                <p className="px-3 pb-2 text-[10.5px] text-slate-500 dark:text-slate-400">No leads match “{q}”.</p>
            ) : (
                <ul className="pb-1">
                    {leadMatches.map((lead) => (
                        <li key={lead.id}>
                            <button
                                type="button"
                                onClick={() => onSelectLead(lead.id)}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100 focus-visible:bg-slate-100 focus-visible:outline-none dark:hover:bg-[#16233A] dark:focus-visible:bg-[#16233A]"
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[11px] font-semibold text-slate-900 dark:text-white">{lead.fullName}</span>
                                    <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">{[lead.companyName, lead.email].filter(Boolean).join(" · ") || "No company or email"}</span>
                                </span>
                                <StatusBadge status={lead.status} />
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            {/* Companies module */}
            <div className="mt-1 border-t border-slate-200 pt-1 dark:border-white/[0.06]">
                <SectionHeader icon={<Building2 className="size-3" aria-hidden="true" />} title="Companies" hint="From the Companies module" />
                {phase === "loading" ? (
                    <div className="space-y-1.5 px-3 py-1.5" aria-busy="true" aria-label="Searching companies">
                        {Array.from({ length: 3 }).map((_, index) => <Skeleton key={index} className="h-12 w-full" />)}
                    </div>
                ) : phase === "error" ? (
                    <div role="alert" className="flex items-center gap-2 px-3 py-2 text-[10.5px] text-rose-600 dark:text-rose-400">
                        <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1">{error}</span>
                        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="shrink-0 font-bold underline">Try again</button>
                    </div>
                ) : phase === "ready" && items.length === 0 ? (
                    <p className="px-3 pb-2 text-[10.5px] text-slate-500 dark:text-slate-400">No companies match “{q}”. Try a company name, person, email, industry, website, city or phone number.</p>
                ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-white/[0.04]" aria-label="Matching companies">
                        {items.map((company) => (
                            <CompanyRow key={company.id} company={company} canCreate={canCreate} onAdd={onAddCompany} />
                        ))}
                    </ul>
                )}
                {phase === "ready" && hasMore ? (
                    <div className="px-3 py-1.5">
                        <button
                            type="button"
                            onClick={() => void loadMore()}
                            disabled={loadingMore}
                            className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 text-[10px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-white/[0.08] dark:text-slate-300 dark:hover:bg-[#16233A]"
                        >
                            {loadingMore ? <Loader2 className="size-3 animate-spin" aria-hidden="true" /> : null} Show more companies
                        </button>
                    </div>
                ) : null}
            </div>
        </div>
    );
}

function SectionHeader({ icon, title, count = null, hint }: { icon: React.ReactNode; title: string; count?: number | null; hint?: string }) {
    return (
        <div className="flex items-center gap-1.5 px-3 pb-1 pt-1.5 text-[9.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {icon}
            <span>{title}</span>
            {count !== null ? <span className="rounded bg-slate-100 px-1 py-px text-[9px] dark:bg-[#16233A]">{count}</span> : null}
            {hint ? <span className="ml-auto truncate pl-2 text-[9.5px] font-medium normal-case tracking-normal">{hint}</span> : null}
        </div>
    );
}

function CompanyRow({ company, canCreate, onAdd }: { company: LeadCompanyResultDTO; canCreate: boolean; onAdd: Props["onAddCompany"] }) {
    const href = websiteHref(company.website, company.domain);
    const matchedContact = company.matchedOn.startsWith("Contact: ")
        ? company.contacts.find((contact) => `Contact: ${contact.fullName}` === company.matchedOn && !contact.existingLead) ?? null
        : null;
    const leadCount = company.existingLeads.length;
    const freeContacts = company.contacts.filter((contact) => !contact.existingLead).length;
    const detail = "inline-flex min-w-0 items-center gap-1 truncate";

    return (
        <li className="flex items-start gap-2.5 px-3 py-2">
            <CompanyLogo name={company.name} domain={company.domain} />
            <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-[11.5px] font-bold text-slate-900 dark:text-white">{company.name}</span>
                    {leadCount > 0 ? (
                        <span
                            title={`Already leads: ${company.existingLeads.map((lead) => lead.name).join(", ")}`}
                            className="inline-flex items-center gap-0.5 rounded-[4px] border border-amber-200 bg-amber-50 px-1 py-px text-[8.5px] font-bold uppercase tracking-wide text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300"
                        >
                            <Users className="size-2.5" aria-hidden="true" /> {leadCount === 1 ? "1 lead" : `${leadCount} leads`}
                        </span>
                    ) : null}
                </div>
                <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {[company.industry, company.location].filter(Boolean).join(" · ") || "Industry and location not stored"}
                </p>
                <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                    {company.email ? <span className={detail}><Mail className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{company.email}</span></span> : null}
                    {company.phone ? <span className={detail}><Phone className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{company.phone}</span></span> : null}
                    {href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={cn(detail, "text-indigo-600 hover:underline dark:text-indigo-400")}>
                            <Globe className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{company.website ?? company.domain}</span>
                        </a>
                    ) : null}
                </div>
                <p className="mt-0.5 truncate text-[9.5px] text-slate-400 dark:text-slate-500">
                    Matched on {company.matchedOn.replace(/^Contact: /, "contact ")}
                    {company.contacts.length ? ` · ${company.contacts.length} contact${company.contacts.length === 1 ? "" : "s"} stored${freeContacts < company.contacts.length ? `, ${company.contacts.length - freeContacts} already leads` : ""}` : ""}
                </p>
            </div>
            {canCreate ? (
                <button
                    type="button"
                    onClick={() => onAdd(company, matchedContact?.id ?? null)}
                    aria-label={`Add ${company.name} as a lead`}
                    className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-indigo-600 px-2.5 text-[10px] font-bold text-white shadow-sm transition-colors hover:bg-indigo-500"
                >
                    <Plus className="size-3" aria-hidden="true" /> Add as Lead
                </button>
            ) : null}
        </li>
    );
}
