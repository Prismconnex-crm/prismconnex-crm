"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { companyLogoUrl } from "@/lib/leads/company-search";

function initials(name: string) {
    const letters = name
        .replace(/[^A-Za-z0-9\u00C0-\uFFFF\s]/g, " ")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => word[0]?.toUpperCase() ?? "")
        .join("");
    return letters || "?";
}

/** The company's site favicon (as on the Companies page), or its initials. */
export function CompanyLogo({ name, domain, className }: { name: string; domain: string | null; className?: string }) {
    const url = companyLogoUrl(domain);
    const [failed, setFailed] = useState<string | null>(null);

    if (url && failed !== url) {
        return (
            <span className={cn("flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-white dark:border-white/[0.08] dark:bg-[#0B1220]", className)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- external favicon, sized by CSS */}
                <img src={url} alt="" loading="lazy" className="size-5 object-contain" onError={() => setFailed(url)} />
            </span>
        );
    }
    return (
        <span
            aria-hidden="true"
            className={cn("flex size-8 shrink-0 items-center justify-center rounded-md border border-indigo-200 bg-indigo-50 text-[10px] font-bold text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300", className)}
        >
            {initials(name)}
        </span>
    );
}
