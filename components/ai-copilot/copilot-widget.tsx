"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, Check, Copy, ExternalLink, RotateCcw, Sparkles, Trash2, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { readJsonResponse } from "@/lib/http/read-json";
import type { CopilotReply } from "@/lib/ai-chat/types";
import {
    loadThread,
    pageContextFrom,
    parseReply,
    quickPrompts,
    saveThread,
    toRequestMessages,
    toolTrace,
    type Block,
    type CopilotThreadItem,
    type Inline,
} from "./copilot-logic";

/**
 * Prism AI Copilot — floating button + chat panel on every /app page.
 * Talks to POST /api/ai-chat; the thread survives refreshes via sessionStorage.
 * Logic lives in copilot-logic.ts (tested); this component only renders.
 */

let idSeq = 0;
const newId = () => `m${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export function CopilotWidget() {
    const pathname = usePathname() ?? "/app";
    const searchParams = useSearchParams();
    const context = useMemo(() => pageContextFrom(pathname, searchParams), [pathname, searchParams]);

    const [open, setOpen] = useState(false);
    const [thread, setThread] = useState<CopilotThreadItem[]>([]);
    const [input, setInput] = useState("");
    const [pending, setPending] = useState(false);
    const [configured, setConfigured] = useState<boolean | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => setThread(loadThread(typeof window === "undefined" ? null : window.sessionStorage)), []);
    useEffect(() => saveThread(typeof window === "undefined" ? null : window.sessionStorage, thread), [thread]);

    useEffect(() => {
        if (!open || configured !== null) return;
        fetch("/api/ai-chat", { cache: "no-store" })
            .then((res) => readJsonResponse<{ configured?: boolean }>(res))
            .then((body) => setConfigured(body?.configured ?? false))
            .catch(() => setConfigured(null));
    }, [open, configured]);

    useEffect(() => {
        if (open) window.setTimeout(() => inputRef.current?.focus(), 50);
    }, [open]);

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    }, [thread, pending]);

    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open]);

    const send = useCallback(
        async (text: string, base?: CopilotThreadItem[]) => {
            const content = text.trim();
            if (!content || pending) return;
            const history = [...(base ?? thread), { id: newId(), role: "user" as const, content }];
            setThread(history);
            setInput("");
            setPending(true);
            try {
                const res = await fetch("/api/ai-chat", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        messages: toRequestMessages(history),
                        context: { path: context.path, exhibitorId: context.exhibitorId, companyName: context.companyName },
                    }),
                });
                const body = await readJsonResponse<CopilotReply & { error?: { message?: string; details?: { code?: string } } }>(res);
                if (res.ok && body?.reply) {
                    setThread((t) => [...t, { id: newId(), role: "assistant", content: body.reply, links: body.links, tools: body.tools }]);
                } else {
                    if (body?.error?.details?.code === "AI_NOT_CONFIGURED") setConfigured(false);
                    setThread((t) => [
                        ...t,
                        { id: newId(), role: "assistant", content: body?.error?.message ?? "Something went wrong. Please try again.", error: true },
                    ]);
                }
            } catch {
                setThread((t) => [...t, { id: newId(), role: "assistant", content: "Couldn't reach the server. Please try again.", error: true }]);
            } finally {
                setPending(false);
            }
        },
        [context, pending, thread]
    );

    /** Re-sends the user message before a failed reply. */
    const retry = (errorId: string) => {
        const index = thread.findIndex((m) => m.id === errorId);
        const question = thread.slice(0, index).reverse().find((m) => m.role === "user");
        if (!question) return;
        const base = thread.slice(0, thread.indexOf(question));
        void send(question.content, base);
    };

    return (
        <>
            <AnimatePresence>
                {open ? (
                    <motion.section
                        key="copilot-panel"
                        role="dialog"
                        aria-label="Prism AI Copilot"
                        initial={{ opacity: 0, y: 16, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 16, scale: 0.98 }}
                        transition={{ duration: 0.18 }}
                        className="fixed inset-x-3 bottom-24 top-20 z-[90] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:right-6 sm:top-auto sm:h-[min(640px,calc(100vh-8rem))] sm:w-[420px] dark:border-[#22304A] dark:bg-[#0B1220]"
                    >
                        <header className="flex items-center gap-3 border-b border-slate-200 bg-gradient-to-r from-indigo-600 to-indigo-500 px-4 py-3 text-white dark:border-[#22304A] dark:from-[#1E1B4B] dark:to-[#111B2E]">
                            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-white/20">
                                <Sparkles className="size-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                                <p className="text-[14px] font-bold leading-tight">Prism AI Copilot</p>
                                <p className="truncate text-[11px] text-white/75">
                                    {context.exhibitorId && context.companyName ? `Context: ${context.companyName}` : "Companies · exhibitors · events · people · deals"}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setThread([])}
                                disabled={!thread.length || pending}
                                title="Clear chat"
                                aria-label="Clear chat"
                                className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40"
                            >
                                <Trash2 className="size-4" />
                            </button>
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                title="Close"
                                aria-label="Close Copilot"
                                className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
                            >
                                <X className="size-4" />
                            </button>
                        </header>

                        <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
                            {configured === false ? (
                                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12px] leading-relaxed text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
                                    The Copilot isn&apos;t connected to an AI model yet. An admin needs to set <code className="font-mono">GEMINI_API_KEY</code> (or{" "}
                                    <code className="font-mono">OPENAI_API_KEY</code> + <code className="font-mono">OPENAI_MODEL</code>) on the server.
                                </div>
                            ) : null}

                            {thread.length === 0 ? (
                                <div className="space-y-3 pt-2">
                                    <div>
                                        <p className="text-[15px] font-bold text-slate-900 dark:text-white">How can I help?</p>
                                        <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-slate-400">
                                            Search your CRM, summarize a company, or draft outreach. I only read data — I never change it.
                                        </p>
                                    </div>
                                    <div className="grid gap-2">
                                        {quickPrompts(context).map((prompt) => (
                                            <button
                                                key={prompt}
                                                type="button"
                                                onClick={() => void send(prompt)}
                                                disabled={pending}
                                                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-[12.5px] font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 dark:border-[#22304A] dark:bg-[#111B2E] dark:text-slate-200 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-500/10 dark:hover:text-indigo-200"
                                            >
                                                {prompt}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ) : (
                                thread.map((item) => <ThreadItem key={item.id} item={item} onRetry={() => retry(item.id)} disabled={pending} />)
                            )}

                            {pending ? (
                                <div className="flex items-center gap-1.5 px-1 py-2" aria-label="Copilot is thinking">
                                    {[0, 1, 2].map((i) => (
                                        <span key={i} className="size-1.5 animate-bounce rounded-full bg-indigo-400" style={{ animationDelay: `${i * 120}ms` }} />
                                    ))}
                                    <span className="ml-1.5 text-[11.5px] text-slate-500 dark:text-slate-400">Thinking…</span>
                                </div>
                            ) : null}
                        </div>

                        <form
                            onSubmit={(event) => {
                                event.preventDefault();
                                void send(input);
                            }}
                            className="border-t border-slate-200 p-3 dark:border-[#22304A]"
                        >
                            <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-[#22304A] dark:bg-[#111B2E]">
                                <textarea
                                    ref={inputRef}
                                    value={input}
                                    onChange={(event) => setInput(event.target.value)}
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter" && !event.shiftKey) {
                                            event.preventDefault();
                                            void send(input);
                                        }
                                    }}
                                    rows={1}
                                    maxLength={4000}
                                    placeholder="Ask about companies, events, people, deals…"
                                    className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent text-[13px] text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
                                />
                                <button
                                    type="submit"
                                    disabled={!input.trim() || pending}
                                    aria-label="Send"
                                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white transition-colors hover:bg-indigo-500 disabled:opacity-40"
                                >
                                    <ArrowUp className="size-4" />
                                </button>
                            </div>
                            <p className="mt-1.5 px-1 text-[10.5px] text-slate-400">AI answers can be wrong — check before you send anything.</p>
                        </form>
                    </motion.section>
                ) : null}
            </AnimatePresence>

            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-label={open ? "Close Prism AI Copilot" : "Open Prism AI Copilot"}
                aria-expanded={open}
                className="fixed bottom-6 right-6 z-[90] inline-flex size-14 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-indigo-500 text-white shadow-[0_10px_30px_-6px_rgba(79,70,229,0.6)] ring-1 ring-white/10 transition-transform hover:scale-105 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-400/50 dark:from-indigo-500 dark:to-[#1E1B4B]"
            >
                {open ? <X className="size-6" /> : <Sparkles className="size-6" />}
            </button>
        </>
    );
}

function ThreadItem({ item, onRetry, disabled }: { item: CopilotThreadItem; onRetry: () => void; disabled: boolean }) {
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) return;
        const t = window.setTimeout(() => setCopied(false), 1500);
        return () => window.clearTimeout(t);
    }, [copied]);

    if (item.role === "user") {
        return (
            <div className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-3.5 py-2 text-[13px] text-white">{item.content}</p>
            </div>
        );
    }

    if (item.error) {
        return (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
                <p>{item.content}</p>
                <button type="button" onClick={onRetry} disabled={disabled} className="mt-1.5 inline-flex items-center gap-1 font-semibold hover:underline disabled:opacity-50">
                    <RotateCcw className="size-3" /> Retry
                </button>
            </div>
        );
    }

    const trace = toolTrace(item.tools);
    return (
        <div className="group max-w-[92%]">
            {trace ? <p className="mb-1 text-[10.5px] font-medium uppercase tracking-wide text-slate-400">{trace}</p> : null}
            <div className="space-y-2 rounded-2xl rounded-bl-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-slate-800 dark:border-[#22304A] dark:bg-[#111B2E] dark:text-slate-100">
                {parseReply(item.content).map((block, i) => (
                    <ReplyBlock key={i} block={block} />
                ))}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {item.links?.map((link) => (
                    <Link
                        key={link.href}
                        href={link.href}
                        className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:bg-indigo-500/20"
                    >
                        <ExternalLink className="size-3 shrink-0" />
                        <span className="truncate">{link.label}</span>
                    </Link>
                ))}
                <button
                    type="button"
                    onClick={() => void navigator.clipboard?.writeText(item.content).then(() => setCopied(true), () => {})}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
                    aria-label="Copy answer"
                >
                    {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                    {copied ? "Copied" : "Copy"}
                </button>
            </div>
        </div>
    );
}

function Inlines({ parts }: { parts: Inline[] }) {
    return (
        <>
            {parts.map((part, i) => (
                <Fragment key={i}>{part.bold ? <strong className="font-semibold">{part.text}</strong> : part.text}</Fragment>
            ))}
        </>
    );
}

function ReplyBlock({ block }: { block: Block }) {
    if (block.type === "heading") return <p className="font-bold text-slate-900 dark:text-white"><Inlines parts={block.inline} /></p>;
    if (block.type === "list") {
        return (
            <ul className="list-disc space-y-1 pl-4">
                {block.items.map((item, i) => (
                    <li key={i}>
                        <Inlines parts={item} />
                    </li>
                ))}
            </ul>
        );
    }
    return <p className="whitespace-pre-wrap"><Inlines parts={block.inline} /></p>;
}
