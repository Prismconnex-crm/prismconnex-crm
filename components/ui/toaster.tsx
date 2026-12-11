"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import * as ToastPrimitive from "@radix-ui/react-toast";
import { AlertCircle, CheckCircle2, X } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * App-wide toasts on @radix-ui/react-toast (already a dependency, previously
 * never mounted). `ToasterProvider` sits in the app shell; any client
 * component calls `useToast().toast({ kind, title, description })`.
 * Outside the provider (e.g. a server-rendered test) `toast` is a no-op.
 */

export type ToastKind = "success" | "error";
type ToastInput = { kind: ToastKind; title: string; description?: string };
type ToastItem = ToastInput & { id: number };

const ToastContext = createContext<{ toast: (input: ToastInput) => void } | null>(null);
const NOOP = { toast: () => {} };

export function useToast() {
    return useContext(ToastContext) ?? NOOP;
}

const MAX_VISIBLE = 3;
let nextId = 1;

export function ToasterProvider({ children }: { children: React.ReactNode }) {
    const [items, setItems] = useState<ToastItem[]>([]);

    const toast = useCallback((input: ToastInput) => {
        setItems((current) => [...current, { ...input, id: nextId++ }].slice(-MAX_VISIBLE));
    }, []);
    const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);
    const value = useMemo(() => ({ toast }), [toast]);

    return (
        <ToastContext.Provider value={value}>
            <ToastPrimitive.Provider swipeDirection="right" duration={4000}>
                {children}
                {items.map((item) => (
                    <ToastPrimitive.Root
                        key={item.id}
                        // Errors are announced assertively; confirmations politely.
                        type={item.kind === "error" ? "foreground" : "background"}
                        duration={item.kind === "error" ? 6000 : 4000}
                        onOpenChange={(open) => {
                            if (!open) dismiss(item.id);
                        }}
                        className={cn(
                            "pointer-events-auto flex w-full items-start gap-2.5 rounded-[10px] border bg-white px-3.5 py-3 shadow-lg",
                            "dark:bg-[#111B2E] dark:shadow-black/40",
                            "transition-opacity data-[state=closed]:opacity-0",
                            "data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)]",
                            item.kind === "error"
                                ? "border-rose-200 dark:border-rose-500/30"
                                : "border-slate-200 dark:border-[#22304A]"
                        )}
                    >
                        {item.kind === "error" ? (
                            <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-500" aria-hidden="true" />
                        ) : (
                            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" aria-hidden="true" />
                        )}
                        <div className="min-w-0 flex-1">
                            <ToastPrimitive.Title className="text-[13px] font-semibold text-slate-900 dark:text-white">
                                {item.title}
                            </ToastPrimitive.Title>
                            {item.description ? (
                                <ToastPrimitive.Description className="mt-0.5 text-[12px] text-slate-600 dark:text-slate-300">
                                    {item.description}
                                </ToastPrimitive.Description>
                            ) : null}
                        </div>
                        <ToastPrimitive.Close
                            aria-label="Dismiss"
                            className="inline-flex size-5 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                        >
                            <X className="size-3.5" />
                        </ToastPrimitive.Close>
                    </ToastPrimitive.Root>
                ))}
                <ToastPrimitive.Viewport className="fixed bottom-4 right-4 z-[100] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none" />
            </ToastPrimitive.Provider>
        </ToastContext.Provider>
    );
}
