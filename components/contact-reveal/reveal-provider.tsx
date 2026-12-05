"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { readJsonResponse } from "@/lib/http/read-json";
import type { RevealQuotaDTO } from "@/models/contact-reveal";
import { interpretQuotaResponse, interpretRevealResponse, shouldShowPaywall } from "./reveal-outcome";
import { UpgradeModal } from "./upgrade-modal";

/**
 * Shared state for masked contact emails across every page in the app shell:
 * the workspace's reveal quota, emails revealed this session (keyed by token —
 * tokens are deterministic per address, so one reveal updates every copy on
 * the page), and the upgrade modal. The server enforces everything; this only
 * mirrors it. Thin by design — the logic is in reveal-outcome.ts.
 */

type RevealContextValue = {
    quota: RevealQuotaDTO | null;
    revealed: Record<string, string>;
    pending: Record<string, boolean>;
    errors: Record<string, string>;
    reveal: (token: string) => Promise<void>;
    openUpgrade: () => void;
};

const RevealContext = createContext<RevealContextValue | null>(null);

export function useContactReveal() {
    return useContext(RevealContext);
}

export function ContactRevealProvider({ children }: { children: React.ReactNode }) {
    const [quota, setQuota] = useState<RevealQuotaDTO | null>(null);
    const [revealed, setRevealed] = useState<Record<string, string>>({});
    const [pending, setPending] = useState<Record<string, boolean>>({});
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [upgradeOpen, setUpgradeOpen] = useState(false);

    // Re-read on focus as well as mount: the shell outlives navigation, and
    // teammates share the workspace's allowance.
    const loadQuota = useCallback(async () => {
        try {
            const res = await fetch("/api/contact-reveal", { cache: "no-store" });
            const next = interpretQuotaResponse(res.status, await readJsonResponse(res));
            if (next) setQuota(next);
        } catch {
            // Keep the last known quota; the server still enforces the limit.
        }
    }, []);

    useEffect(() => {
        void loadQuota();
        const onFocus = () => void loadQuota();
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, [loadQuota]);

    const reveal = useCallback(
        async (token: string) => {
            if (shouldShowPaywall(quota)) {
                setUpgradeOpen(true);
                return;
            }
            setPending((p) => ({ ...p, [token]: true }));
            setErrors(({ [token]: _drop, ...rest }) => rest);
            try {
                const res = await fetch("/api/contact-reveal", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ token }),
                });
                const outcome = interpretRevealResponse(res.status, await readJsonResponse(res));
                if (outcome.kind === "revealed") {
                    setRevealed((r) => ({ ...r, [token]: outcome.email }));
                    setQuota(outcome.quota);
                } else if (outcome.kind === "paywall") {
                    if (outcome.quota) setQuota(outcome.quota);
                    setUpgradeOpen(true);
                } else {
                    setErrors((e) => ({ ...e, [token]: outcome.message }));
                }
            } catch {
                setErrors((e) => ({ ...e, [token]: "Couldn't reach the server. Please try again." }));
            } finally {
                setPending(({ [token]: _drop, ...rest }) => rest);
            }
        },
        [quota]
    );

    const value = useMemo(
        () => ({
            quota,
            revealed,
            pending,
            errors,
            reveal,
            openUpgrade: () => setUpgradeOpen(true),
        }),
        [quota, revealed, pending, errors, reveal]
    );

    return (
        <RevealContext.Provider value={value}>
            {children}
            <UpgradeModal open={upgradeOpen} onOpenChange={setUpgradeOpen} quota={quota} />
        </RevealContext.Provider>
    );
}
