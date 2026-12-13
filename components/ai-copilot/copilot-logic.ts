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
/** The signed-in thread, stored with the (opaque) viewer it belongs to. */
export const PRIVATE_THREAD_STORAGE_KEY = "pcx-copilot-thread-v2";
/** The guest (website assistant) thread: kept apart from any signed-in thread. */
export const GUEST_THREAD_STORAGE_KEY = "pcx-copilot-guest-thread-v1";
const MAX_STORED = 40;

/** Which Copilot the server says this browser gets (GET /api/ai-chat/public). */
export type CopilotMode = "guest" | "authenticated";
export type CopilotModeInfo = { mode: CopilotMode; configured: boolean; viewer: string | null };

export function parseModeInfo(body: unknown): CopilotModeInfo | null {
    const b = body as Partial<CopilotModeInfo> | null;
    if (!b || (b.mode !== "guest" && b.mode !== "authenticated")) return null;
    const viewer = typeof b.viewer === "string" && b.viewer ? b.viewer : null;
    // An "authenticated" answer without a viewer cannot own a private thread: treat it as guest.
    if (b.mode === "authenticated" && !viewer) return { mode: "guest", configured: !!b.configured, viewer: null };
    return { mode: b.mode, configured: !!b.configured, viewer };
}

/** Where each mode talks to. The server decides what each endpoint may do; this only picks the door. */
export const CHAT_ENDPOINTS: Record<CopilotMode, string> = { authenticated: "/api/ai-chat", guest: "/api/ai-chat/public" };

export const GUEST_COPY = {
    subtitle: "Your Prismconnex website assistant",
    welcomeTitle: "How can I help?",
    welcomeBody: "Learn about Prismconnex and its publicly available features. Sign in to access your CRM data.",
    placeholder: "Ask about Prismconnex...",
    footer: "Sign in to access personalized CRM assistance.",
} as const;

/** Only questions the public website itself answers (see lib/ai-chat/public-knowledge.ts). */
export const GUEST_QUICK_PROMPTS = [
    "What is Prismconnex?",
    "What features does Prismconnex offer?",
    "What plans and pricing are available?",
    "How do I sign in?",
] as const;

type OwnedThread = { owner: string; items: unknown };

function validItems(parsed: unknown): CopilotThreadItem[] {
    return Array.isArray(parsed)
        ? parsed.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && typeof m.id === "string")
        : [];
}

/**
 * The thread stored under `key` for `owner`. A thread written by anyone else
 * (another user, or a signed-in user when this is now a guest) is deleted, not
 * returned: private history never carries over to the next person.
 */
export function loadOwnedThread(storage: Pick<Storage, "getItem" | "removeItem"> | null, key: string, owner: string): CopilotThreadItem[] {
    try {
        const raw = storage?.getItem(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as OwnedThread;
        if (parsed && typeof parsed === "object" && parsed.owner === owner) return validItems(parsed.items);
        storage?.removeItem(key);
        return [];
    } catch {
        storage?.removeItem(key);
        return [];
    }
}

export function saveOwnedThread(storage: Pick<Storage, "setItem" | "removeItem"> | null, key: string, owner: string, thread: readonly CopilotThreadItem[]) {
    try {
        if (!thread.length) storage?.removeItem(key);
        else storage?.setItem(key, JSON.stringify({ owner, items: thread.slice(-MAX_STORED) }));
    } catch {
        // Storage full or blocked: the thread simply won't survive a refresh.
    }
}

/** Deletes every stored Copilot thread (signed-in, legacy and guest). Called on sign-out. */
export function clearCopilotHistory(storage: Pick<Storage, "removeItem"> | null) {
    for (const key of [PRIVATE_THREAD_STORAGE_KEY, THREAD_STORAGE_KEY, GUEST_THREAD_STORAGE_KEY]) {
        try {
            storage?.removeItem(key);
        } catch {
            // Blocked storage holds nothing to clear.
        }
    }
}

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
        return validItems(parsed);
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

// ── Launcher (animated robot) ───────────────────────────────────────────────

/** The greeting beside the robot launcher, word for word. */
export const LAUNCHER_GREETING = { title: "Hii! 👋", body: "How can I help you today?" } as const;
export const GREETING_AUTO_HIDE_MS = 6000;
/** Set once the greeting has shown by itself, so it pops up once per browser tab session, not on every page. */
export const GREETING_SEEN_STORAGE_KEY = "pcx-copilot-greeting-seen-v1";

/** Whether the greeting should still appear on its own in this tab session. */
export function shouldAutoGreet(storage: Pick<Storage, "getItem"> | null): boolean {
    try {
        return !storage?.getItem(GREETING_SEEN_STORAGE_KEY);
    } catch {
        return true;
    }
}

/** Called when the greeting has actually appeared (not when it was merely scheduled). */
export function markGreetingSeen(storage: Pick<Storage, "setItem"> | null) {
    try {
        storage?.setItem(GREETING_SEEN_STORAGE_KEY, "1");
    } catch {
        // Blocked storage: it may greet again on the next page load.
    }
}

/**
 * The greeting is visible while it is auto-showing, hovered or focused —
 * never while the chat panel is open.
 */
export function greetingVisible(state: { panelOpen: boolean; autoShowing: boolean; hovered: boolean; focused: boolean }): boolean {
    if (state.panelOpen) return false;
    return state.autoShowing || state.hovered || state.focused;
}

// ── Launcher placement on phones (pure; the launcher measures the page) ─────

export type Rect = { left: number; top: number; width: number; height: number };
export type LauncherSpot = { side: "right" | "left"; top: number };

/**
 * Where the launcher may rest without covering any clickable control.
 *
 * Preference: its home corner (bottom-right); else its current spot if that is
 * still clear (no jumping around); else the clear spot nearest the bottom on
 * the right edge; else the same on the left edge. Spots directly above and
 * below each control are tried, so it settles into the gaps between them.
 * Returns null only when no clear spot exists at all.
 */
export function findLauncherSpot(input: {
    viewport: { width: number; height: number };
    size: number;
    inset: number;
    /** Keep clear of a fixed header at the top. */
    topReserve: number;
    obstacles: Rect[];
    current?: LauncherSpot | null;
    /** Clearance kept from every control. */
    gap?: number;
}): LauncherSpot | null {
    const { viewport, size, inset, topReserve, obstacles } = input;
    const gap = input.gap ?? 6;
    const home = viewport.height - inset - size;

    const columnX = (side: LauncherSpot["side"]) => (side === "right" ? viewport.width - inset - size : inset);
    const blockersFor = (side: LauncherSpot["side"]) => {
        const x0 = columnX(side) - gap;
        const x1 = columnX(side) + size + gap;
        return obstacles.filter((o) => o.left < x1 && o.left + o.width > x0);
    };
    const clear = (side: LauncherSpot["side"], top: number, blockers: Rect[]) =>
        top >= topReserve &&
        top + size <= viewport.height - inset &&
        blockers.every((o) => top + size + gap <= o.top || o.top + o.height + gap <= top);

    const right = blockersFor("right");
    if (clear("right", home, right)) return { side: "right", top: home };
    if (input.current) {
        const blockers = input.current.side === "right" ? right : blockersFor("left");
        if (clear(input.current.side, input.current.top, blockers)) return input.current;
    }

    for (const side of ["right", "left"] as const) {
        const blockers = side === "right" ? right : blockersFor("left");
        const candidates = [home];
        for (const o of blockers) candidates.push(Math.floor(o.top - gap - size), Math.ceil(o.top + o.height + gap));
        const best = candidates
            .filter((top) => top <= home && clear(side, top, blockers))
            .sort((a, b) => b - a)[0];
        if (best !== undefined) return { side, top: best };
    }
    return null;
}
