import { describe, expect, it } from "vitest";
import { detectNewMail, senderDisplayName, type MailboxSnapshot } from "@/lib/notifications/new-mail";

const box = (messages: MailboxSnapshot["messages"], key = "account-a"): MailboxSnapshot => ({ key, provider: "gmail", messages, checkedAt: "2026-12-04T10:00:00Z" });
const mail = (id: string, receivedAt = "2026-12-04T10:01:00Z") => ({ id, receivedAt, sender: "Alice", subject: "Hello" });
describe("new mail popups", () => {
    it("does not announce existing mail on the first successful check", () => {
        const result = detectNewMail(undefined, box([mail("old", "2026-12-01T10:00:00Z")]));
        expect(result.latest).toBeNull();
    });
    it("detects new mail once, including mail arriving in an initially empty inbox", () => {
        const initial = detectNewMail(undefined, box([]));
        const next = detectNewMail(initial.cursor, box([mail("new")]));
        expect(next.latest?.id).toBe("new");
        expect(detectNewMail(next.cursor, box([mail("new")])).latest).toBeNull();
    });
    it("ignores old messages moved into the inbox and selects the latest arrival", () => {
        const initial = detectNewMail(undefined, box([]));
        const next = detectNewMail(initial.cursor, box([mail("old", "2026-12-01T10:00:00Z"), mail("one"), mail("two", "2026-12-04T10:02:00Z")]));
        expect(next.latest?.id).toBe("two");
        expect(detectNewMail(next.cursor, box([mail("one"), mail("two", "2026-12-04T10:02:00Z")])).latest).toBeNull();
    });
    it("handles identical timestamps without repeating already seen messages", () => {
        const initial = detectNewMail(undefined, box([]));
        const next = detectNewMail(initial.cursor, box([mail("one")]));
        expect(detectNewMail(next.cursor, box([mail("one"), mail("two")])).latest?.id).toBe("two");
    });
    it("announces a message indexed after a newer one was already seen", () => {
        const initial = detectNewMail(undefined, box([]));
        const b = detectNewMail(initial.cursor, box([mail("b", "2026-12-04T10:00:20Z")]));
        const a = detectNewMail(b.cursor, box([mail("b", "2026-12-04T10:00:20Z"), mail("a", "2026-12-04T10:00:05Z")]));
        expect(a.latest?.id).toBe("a");
        expect(detectNewMail(a.cursor, box([mail("b", "2026-12-04T10:00:20Z"), mail("a", "2026-12-04T10:00:05Z")])).latest).toBeNull();
    });
    it("extracts sender names and falls back to an address", () => {
        expect(senderDisplayName('"Alice Smith" <alice@example.com>')).toBe("Alice Smith");
        expect(senderDisplayName("alice@example.com")).toBe("alice@example.com");
        expect(senderDisplayName("")).toBe("Unknown sender");
    });
});
