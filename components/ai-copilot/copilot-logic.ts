import type { CopilotLink, CopilotMessage } from "@/lib/ai-chat/types";

/**
 * Pure helpers for the Prism AI Copilot widget (node-tested; the component is thin).
 */

export type CopilotThreadItem = {
    id: string;
    role: "user" | "assistant";
    content: string;
    links?: CopilotLink[];
    tools?: string[];
    /** Set on a failed request; the item is shown as an error with Retry and never sent as history. */
    error?: boolean;
};

export const THREAD_STORAGE_KEY = "pcx-copilot-thread-v1";
const MAX_STORED = 40;

export type PageContext = { path: string; exhibitorId: string | null; companyName: string | null };

/** Page context from the URL: a company profile is /app/companies/<slug>?…&exhibitorId=<id>. */
export function pageContextFrom(pathname: string, params: Pick<URLSearchParams, "get"> | null): PageContext {
    const exhibitorId = params?.get("exhibitorId")?.trim() || null;
    const slug = /^\/app\/companies\/([^/?#]+)/.exec(pathname)?.[1] ?? null;
    const companyName =
        params?.get("companyName")?.trim() ||
        (slug ? decodeURIComponent(slug).replace(/-+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : null);
    return { path: pathname, exhibitorId, companyName: exhibitorId ? companyName : null };
}

export function quickPrompts(context: PageContext): string[] {
    if (context.exhibitorId) {
        const name = context.companyName ?? "this company";
        return [
            `Summarize ${name} and its trade-show presence`,
            `Draft a cold email to ${name}`,
            `Draft a LinkedIn connection note to a contact at ${name}`,
            `Who are the key contacts at ${name}?`,
        ];
    }
    return [
        "Find edtech exhibitors at BETT 2027",
        "Which trade shows are in Germany in 2027?",
        "Find Heads of IT in the United Kingdom",
        "Summarize my open deals",
    ];
}

/** History for the API: real turns only, no error items. */
export function toRequestMessages(thread: readonly CopilotThreadItem[]): CopilotMessage[] {
    return thread.filter((item) => !item.error).map(({ role, content }) => ({ role, content }));
}

export function loadThread(storage: Pick<Storage, "getItem"> | null): CopilotThreadItem[] {
    try {
        const raw = storage?.getItem(THREAD_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed)
            ? parsed.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && typeof m.id === "string")
            : [];
    } catch {
        return [];
    }
}

export function saveThread(storage: Pick<Storage, "setItem" | "removeItem"> | null, thread: readonly CopilotThreadItem[]) {
    try {
        if (!thread.length) storage?.removeItem(THREAD_STORAGE_KEY);
        else storage?.setItem(THREAD_STORAGE_KEY, JSON.stringify(thread.slice(-MAX_STORED)));
    } catch {
        // Storage full or blocked: the thread simply won't survive a refresh.
    }
}

// ── Reply formatting: a tiny, safe markdown subset rendered as React nodes ──

export type Inline = { text: string; bold?: boolean };
export type Block =
    | { type: "heading"; inline: Inline[] }
    | { type: "paragraph"; inline: Inline[] }
    | { type: "list"; items: Inline[][] };

export function parseInline(text: string): Inline[] {
    const out: Inline[] = [];
    const pattern = /\*\*([^*]+)\*\*/g;
    let last = 0;
    for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
        if (m.index > last) out.push({ text: text.slice(last, m.index) });
        out.push({ text: m[1], bold: true });
        last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out.length ? out : [{ text: "" }];
}

export function parseReply(text: string): Block[] {
    const blocks: Block[] = [];
    let paragraph: string[] = [];
    let list: Inline[][] | null = null;
    const flushParagraph = () => {
        if (paragraph.length) blocks.push({ type: "paragraph", inline: parseInline(paragraph.join("\n")) });
        paragraph = [];
    };
    const flushList = () => {
        if (list?.length) blocks.push({ type: "list", items: list });
        list = null;
    };

    for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
        const line = raw.trimEnd();
        // Horizontal rules ("***", "---") just separate blocks.
        if (/^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) {
            flushParagraph();
            flushList();
            continue;
        }
        const bullet = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
        const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
        if (bullet) {
            flushParagraph();
            (list ??= []).push(parseInline(bullet[1]));
        } else if (heading) {
            flushParagraph();
            flushList();
            blocks.push({ type: "heading", inline: parseInline(heading[1]) });
        } else if (!line.trim()) {
            flushParagraph();
            flushList();
        } else {
            flushList();
            paragraph.push(line);
        }
    }
    flushParagraph();
    flushList();
    return blocks;
}

const TOOL_LABELS: Record<string, string> = {
    search_companies: "companies",
    search_exhibitors: "exhibitors",
    get_company_profile: "company profile",
    search_events: "events",
    search_people: "people",
    list_deals: "deals",
};

export function toolTrace(tools: readonly string[] | undefined): string | null {
    const labels = Array.from(new Set((tools ?? []).map((t) => TOOL_LABELS[t]).filter(Boolean)));
    return labels.length ? `Looked up ${labels.join(", ")}` : null;
}
