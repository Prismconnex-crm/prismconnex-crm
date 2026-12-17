"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Infinity as InfinityIcon, Loader2, Sparkles } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { readJsonResponse } from "@/lib/http/read-json";
import { PLANS, type PlanKey } from "@/models/billing";
import type { RevealQuotaDTO } from "@/models/contact-reveal";

/**
 * Paywall shown once a free workspace has spent its free email reveals.
 *
 * No payment provider is connected (see services/billing.service.ts), so the
 * button records an upgrade request via /api/billing/plan-request — the same
 * honest flow as /app/upgrade-plan — and shows the server's message. It never
 * flips the plan itself; an admin does, after which every email is unmasked.
 */

const PAID: PlanKey[] = ["PROFESSIONAL", "ENTERPRISE"];

export function UpgradeModal({
    open,
    onOpenChange,
    quota,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    quota: RevealQuotaDTO | null;
}) {
    const [selected, setSelected] = useState<PlanKey>("PROFESSIONAL");
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

    const submit = async () => {
        setPending(true);
        setMessage(null);
        try {
            const res = await fetch("/api/billing/plan-request", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ plan: selected }),
            });
            const body = await readJsonResponse<{ message?: string; error?: { message?: string } }>(res);
            setMessage(
                res.ok
                    ? { tone: "ok", text: body?.message ?? "Upgrade request recorded." }
                    : { tone: "error", text: body?.error?.message ?? "Couldn't send the upgrade request." }
            );
        } catch {
            setMessage({ tone: "error", text: "Couldn't reach the server. Please try again." });
        } finally {
            setPending(false);
        }
    };

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                onOpenChange(next);
                if (!next) setMessage(null);
            }}
        >
            <DialogContent className="max-w-[560px] border-slate-200 bg-white p-0 dark:border-[#22304A] dark:bg-[#0B1220]">
                <div className="rounded-t-2xl bg-gradient-to-br from-indigo-600 via-indigo-500 to-fuchsia-500 px-6 pb-6 pt-7 text-white">
                    <span className="inline-flex size-10 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
                        <Sparkles className="size-5" />
                    </span>
                    <DialogTitle className="mt-4 text-[20px] font-bold tracking-tight">
                        Unlock unlimited email reveals
                    </DialogTitle>
                    <DialogDescription className="mt-1.5 text-[13px] leading-relaxed text-white/85">
                        {quota
                            ? `You've used all ${quota.freeLimit} free reveals on this workspace. `
                            : "You've used all your free reveals. "}
                        Upgrade to a paid plan and every contact email is shown in full — no reveal limits.
                    </DialogDescription>
                </div>

                <div className="space-y-3 px-6 py-5">
                    {PLANS.filter((plan) => PAID.includes(plan.key)).map((plan) => {
                        const active = selected === plan.key;
                        return (
                            <button
                                key={plan.key}
                                type="button"
                                onClick={() => setSelected(plan.key)}
                                aria-pressed={active}
                                className={cn(
                                    "w-full rounded-xl border p-4 text-left transition-colors",
                                    active
                                        ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500 dark:border-indigo-400 dark:bg-indigo-500/10 dark:ring-indigo-400"
                                        : "border-slate-200 hover:border-slate-300 dark:border-[#22304A] dark:hover:border-[#2E3F5E]"
                                )}
                            >
                                <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[14px] font-bold text-slate-900 dark:text-white">{plan.name}</span>
                                    <span className="text-[13px] font-semibold text-slate-900 dark:text-white">
                                        {plan.price}
                                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{plan.period}</span>
                                    </span>
                                </div>
                                <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">{plan.description}</p>
                                <ul className="mt-2.5 grid gap-1 text-[12px] text-slate-600 dark:text-slate-300 sm:grid-cols-2">
                                    <li className="flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
                                        <InfinityIcon className="size-3.5" /> Unlimited email reveals
                                    </li>
                                    {plan.features.slice(0, 3).map((feature) => (
                                        <li key={feature} className="flex items-center gap-1.5">
                                            <Check className="size-3.5 text-emerald-500" /> {feature}
                                        </li>
                                    ))}
                                </ul>
                            </button>
                        );
                    })}

                    {message ? (
                        <p
                            role="status"
                            className={cn(
                                "rounded-lg px-3 py-2 text-[12px]",
                                message.tone === "ok"
                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                                    : "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300"
                            )}
                        >
                            {message.text}
                        </p>
                    ) : null}
                </div>

                <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-6 py-4 dark:border-[#22304A] sm:flex-row sm:items-center sm:justify-between">
                    <Link
                        href="/app/upgrade-plan"
                        onClick={() => onOpenChange(false)}
                        className="text-center text-[12px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                    >
                        Compare all plans
                    </Link>
                    <button
                        type="button"
                        onClick={() => void submit()}
                        disabled={pending}
                        className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-60"
                    >
                        {pending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                        Upgrade to {PLANS.find((plan) => plan.key === selected)?.name}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
