import { describe, expect, it } from "vitest";

import { loadThread, pageContextFrom, parseReply, quickPrompts, saveThread, toRequestMessages, toolTrace, THREAD_STORAGE_KEY } from "@/components/ai-copilot/copilot-logic";

describe("copilot widget logic", () => {
    it("reads the company from a profile URL", () => {
        const ctx = pageContextFrom("/app/companies/ab-studios", new URLSearchParams("source=bett&exhibitorId=ex1"));
        expect(ctx).toEqual({ path: "/app/companies/ab-studios", exhibitorId: "ex1", companyName: "Ab Studios" });
        expect(quickPrompts(ctx)[1]).toBe("Draft a cold email to Ab Studios");
        expect(pageContextFrom("/app/people", new URLSearchParams("exhibitorId=ex2&companyName=Aresline")).companyName).toBe("Aresline");
        expect(pageContextFrom("/app/deals", null)).toEqual({ path: "/app/deals", exhibitorId: null, companyName: null });
    });

    it("never sends error items as history", () => {
        expect(
            toRequestMessages([
                { id: "1", role: "user", content: "q" },
                { id: "2", role: "assistant", content: "fail", error: true },
                { id: "3", role: "assistant", content: "a" },
            ])
        ).toEqual([{ role: "user", content: "q" }, { role: "assistant", content: "a" }]);
    });

    it("persists and restores the thread, dropping malformed entries", () => {
        const store = new Map<string, string>();
        const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
        saveThread(storage, [{ id: "1", role: "user", content: "hi" }]);
        expect(loadThread(storage)).toEqual([{ id: "1", role: "user", content: "hi" }]);
        store.set(THREAD_STORAGE_KEY, JSON.stringify([{ role: "system", content: "x", id: "9" }, "junk"]));
        expect(loadThread(storage)).toEqual([]);
        saveThread(storage, []);
        expect(store.has(THREAD_STORAGE_KEY)).toBe(false);
    });

    it("parses headings, bullets, numbered items, paragraphs and bold — as data, not HTML", () => {
        const blocks = parseReply("## Summary\nThey make **VR** kits.\n\n- One\n2. Two\n<script>x</script>");
        expect(blocks).toEqual([
            { type: "heading", inline: [{ text: "Summary" }] },
            { type: "paragraph", inline: [{ text: "They make " }, { text: "VR", bold: true }, { text: " kits." }] },
            { type: "list", items: [[{ text: "One" }], [{ text: "Two" }]] },
            { type: "paragraph", inline: [{ text: "<script>x</script>" }] },
        ]);
    });

    it("treats horizontal rules as block separators", () => {
        expect(parseReply("Intro\n***\nBody\n---")).toEqual([
            { type: "paragraph", inline: [{ text: "Intro" }] },
            { type: "paragraph", inline: [{ text: "Body" }] },
        ]);
    });

    it("describes which data was looked up", () => {
        expect(toolTrace(["search_exhibitors", "get_company_profile", "get_company_profile"])).toBe("Looked up exhibitors, company profile");
        expect(toolTrace([])).toBeNull();
    });
});

describe("copilot launcher greeting", () => {
    it("uses the exact greeting text and a 6 second auto-hide", async () => {
        const { LAUNCHER_GREETING, GREETING_AUTO_HIDE_MS } = await import("@/components/ai-copilot/copilot-logic");
        expect(LAUNCHER_GREETING).toEqual({ title: "Hii! 👋", body: "How can I help you today?" });
        expect(GREETING_AUTO_HIDE_MS).toBe(6000);
    });

    it("greets by itself once per tab session", async () => {
        const { shouldAutoGreet, markGreetingSeen } = await import("@/components/ai-copilot/copilot-logic");
        const data = new Map<string, string>();
        const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
        expect(shouldAutoGreet(storage)).toBe(true);
        // Only an actual appearance counts (a scheduled-then-cancelled one does not).
        expect(shouldAutoGreet(storage)).toBe(true);
        markGreetingSeen(storage);
        expect(shouldAutoGreet(storage)).toBe(false);
        expect(shouldAutoGreet(null)).toBe(true);
    });

    it("shows on auto, hover or focus, and never while the panel is open", async () => {
        const { greetingVisible } = await import("@/components/ai-copilot/copilot-logic");
        const base = { panelOpen: false, autoShowing: false, hovered: false, focused: false };
        expect(greetingVisible(base)).toBe(false);
        expect(greetingVisible({ ...base, autoShowing: true })).toBe(true);
        expect(greetingVisible({ ...base, hovered: true })).toBe(true);
        expect(greetingVisible({ ...base, focused: true })).toBe(true);
        expect(greetingVisible({ panelOpen: true, autoShowing: true, hovered: true, focused: true })).toBe(false);
    });
});

describe("copilot launcher placement on phones", () => {
    const vp = { width: 390, height: 844 };
    const base = { viewport: vp, size: 52, inset: 16, topReserve: 64 };
    const fullWidth = (top: number, height = 42) => ({ left: 16, top, width: 358, height });

    it("stays home when the corner is clear", async () => {
        const { findLauncherSpot } = await import("@/components/ai-copilot/copilot-logic");
        expect(findLauncherSpot({ ...base, obstacles: [fullWidth(200)] })).toEqual({ side: "right", top: 776 });
    });

    it("moves into the nearest gap above a control covering the corner, with clearance", async () => {
        const { findLauncherSpot } = await import("@/components/ai-copilot/copilot-logic");
        // Sign-in layout: Sign In 600–642, Google 707–749, Microsoft 760–802.
        const obstacles = [fullWidth(600), fullWidth(707), fullWidth(760)];
        const spot = findLauncherSpot({ ...base, obstacles })!;
        expect(spot.side).toBe("right");
        for (const o of obstacles) expect(spot.top + 52 <= o.top || o.top + o.height <= spot.top).toBe(true);
        expect(spot.top).toBe(649); // lowest clear top between Sign In (ends 642) and Google (starts 707)
    });

    it("keeps its current clear spot instead of jumping", async () => {
        const { findLauncherSpot } = await import("@/components/ai-copilot/copilot-logic");
        const obstacles = [fullWidth(760)];
        expect(findLauncherSpot({ ...base, obstacles, current: { side: "right", top: 300 } })).toEqual({ side: "right", top: 300 });
    });

    it("uses the left edge when the right edge is full, and gives up only when nothing is clear", async () => {
        const { findLauncherSpot } = await import("@/components/ai-copilot/copilot-logic");
        const rightColumn = { left: 300, top: 0, width: 90, height: 844 };
        expect(findLauncherSpot({ ...base, obstacles: [rightColumn] })).toEqual({ side: "left", top: 776 });
        expect(findLauncherSpot({ ...base, obstacles: [{ left: 0, top: 0, width: 390, height: 844 }] })).toBeNull();
    });
});
