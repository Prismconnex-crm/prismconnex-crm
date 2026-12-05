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
