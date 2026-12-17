"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Eye, Loader2, Lock } from "lucide-react";

import { cn } from "@/lib/utils";
import type { ProtectedEmail } from "@/models/contact-reveal";
import { quotaLabel } from "./reveal-outcome";
import { useContactReveal } from "./reveal-provider";

/**
 * One contact email: masked with a Reveal button until unlocked, then the full
 * address (mailto) with a copy button. The masked form is all the DOM holds —
 * the real address only arrives in the POST /api/contact-reveal response.
 */
export function RevealableEmail({
    value,
    className,
    linkClassName,
}: {
    value: ProtectedEmail;
    className?: string;
    linkClassName?: string;
}) {
    const ctx = useContactReveal();
    const token = value.state === "masked" ? value.token : null;
    const email = value.state === "revealed" ? value.email : token ? ctx?.revealed[token] : undefined;

    if (email) return <RevealedEmail email={email} className={className} linkClassName={linkClassName} />;
    if (value.state !== "masked") return null;

    const pending = token ? !!ctx?.pending[token] : false;
    const error = token ? ctx?.errors[token] : undefined;
    const quota = ctx?.quota ?? null;
    const outOfFree = !!quota && !quota.unlimited && quota.freeRemaining <= 0;
    const title = !token
        ? "Reload to reveal this email"
        : outOfFree
          ? "Free reveals used up — upgrade to reveal"
          : quota && !quota.unlimited
            ? `Reveal email (uses 1 of your free reveals — ${quotaLabel(quota)})`
            : "Reveal email";

    // Only an in-flight request disables the button: the click reveals, or at
    // 0 free reveals opens the upgrade modal. A token is missing only when the
    // data was loaded before the session had its workspace (resolveTenant now
    // provisions one), so a reload fetches tokens.
    const onClick = (event: React.MouseEvent) => {
        event.stopPropagation();
        if (token) void ctx?.reveal(token);
        else window.location.reload();
    };

    return (
        <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
            <span className="select-none truncate tracking-wide text-slate-500 dark:text-slate-400" aria-label="Email hidden">
                {value.masked}
            </span>
            <button
                type="button"
                disabled={pending}
                aria-busy={pending || undefined}
                onClick={onClick}
                title={error ?? title}
                aria-label={title}
                className={cn(
                    "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 text-[11px] font-semibold transition-colors disabled:cursor-wait disabled:opacity-70",
                    outOfFree
                        ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300"
                        : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:bg-indigo-500/20",
                    error && "border-red-300 text-red-600 dark:border-red-500/40 dark:text-red-300"
                )}
            >
                {pending ? <Loader2 className="size-3 animate-spin" /> : outOfFree ? <Lock className="size-3" /> : <Eye className="size-3" />}
                Reveal
            </button>
        </span>
    );
}

function RevealedEmail({ email, className, linkClassName }: { email: string; className?: string; linkClassName?: string }) {
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) return;
        const timer = window.setTimeout(() => setCopied(false), 1500);
        return () => window.clearTimeout(timer);
    }, [copied]);

    return (
        <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
            <a
                href={`mailto:${email}`}
                onClick={(event) => event.stopPropagation()}
                className={cn("truncate hover:text-indigo-600 dark:hover:text-indigo-300", linkClassName)}
            >
                {email}
            </a>
            <button
                type="button"
                onClick={(event) => {
                    event.stopPropagation();
                    void navigator.clipboard?.writeText(email).then(() => setCopied(true), () => {});
                }}
                title={copied ? "Copied" : "Copy email"}
                aria-label={copied ? "Copied" : `Copy ${email}`}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
            >
                {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
            </button>
        </span>
    );
}

/** The workspace's remaining free reveals, e.g. "7/10 free reveals left". Hidden on paid plans. */
export function RevealQuotaBadge({ className }: { className?: string }) {
    const ctx = useContactReveal();
    const quota = ctx?.quota;
    if (!quota || quota.unlimited) return null;
    const out = quota.freeRemaining <= 0;
    return (
        <span
            className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                out
                    ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300"
                    : "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300",
                className
            )}
        >
            <Eye className="size-3" />
            {quotaLabel(quota)}
            {out ? (
                <button type="button" onClick={() => ctx?.openUpgrade()} className="ml-0.5 underline underline-offset-2">
                    Upgrade
                </button>
            ) : null}
        </span>
    );
}
