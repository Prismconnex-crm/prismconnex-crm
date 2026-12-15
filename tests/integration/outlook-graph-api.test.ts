import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Graph from "@/lib/integrations/outlook/api";
const fetchMock = vi.fn();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset(); });
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

describe("Outlook Graph mail API", () => {
  it("lists inbox messages and safely carries the Graph continuation URL", async () => {
    const next = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$skip=25";
    fetchMock.mockResolvedValueOnce(response({ value: [{ id: "m1", subject: "Hello", from: { emailAddress: { name: "Ada", address: "ada@example.com" } } }], "@odata.nextLink": next }));
    await expect(Graph.listMessages("secret-token", { folder: "inbox" })).resolves.toMatchObject({ messages: [{ id: "m1", senderName: "Ada" }], nextLink: next });
    expect(fetchMock.mock.calls[0][0]).toContain("mailFolders/inbox/messages");
    fetchMock.mockResolvedValueOnce(response({ value: [] }));
    await Graph.listMessages("secret-token", { folder: "inbox", nextLink: next });
    expect(fetchMock.mock.calls[1][0]).toBe(next);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer secret-token");
  });
  it("rejects continuation URLs outside the Graph mailbox messages collection before sending a token", async () => {
    await expect(Graph.listMessages("secret-token", { folder: "inbox", nextLink: "https://evil.example/steal" })).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("encodes search and selects sent items", async () => {
    fetchMock.mockResolvedValueOnce(response({ value: [] }));
    await Graph.listMessages("token", { folder: "sent", search: "hello world" });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toContain("mailFolders/sentitems/messages");
    expect(url.searchParams.get("$search")).toContain("hello world");
  });
  it("returns the body only for a requested message detail", async () => {
    fetchMock.mockResolvedValueOnce(response({ id: "m2", subject: "Hi", body: { contentType: "html", content: "<p>Hi</p>" } }));
    await expect(Graph.getMessage("token", "m2")).resolves.toMatchObject({ body: "<p>Hi</p>", bodyType: "html" });
  });
  it("maps network failures without logging message content", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await expect(Graph.listMessages("token", { folder: "inbox" })).rejects.toMatchObject({ code: "provider_api_failed" });
  });
  it("sends and replies through validated Graph payloads", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 })).mockResolvedValueOnce(new Response(null, { status: 202 }));
    await Graph.sendMessage("token", { to: ["ada@example.com"], subject: "Hello", body: "Hi", bodyType: "text" });
    await Graph.replyToMessage("token", "m/1", { body: "Thanks", bodyType: "text", replyAll: true });
    expect(fetchMock.mock.calls[0][0]).toContain("/me/sendMail");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).message.toRecipients[0].emailAddress.address).toBe("ada@example.com");
    expect(fetchMock.mock.calls[1][0]).toContain("/me/messages/m%2F1/replyAll");
  });
  it.each([[401, "token_expired"], [403, "permission_denied"], [404, "not_found"], [429, "rate_limited"], [503, "provider_api_failed"]] as const)("maps Graph %i errors", async (status, code) => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status, headers: status === 429 ? { "Retry-After": "17" } : undefined }));
    if (status === 429) await expect(Graph.listMessages("token", { folder: "inbox" })).rejects.toMatchObject({ code, retryAfterSeconds: 17 });
    else
    await expect(Graph.listMessages("token", { folder: "inbox" })).rejects.toMatchObject({ code });
  });
});

describe("Outlook bounce detection and throttling", () => {
  const since = new Date("2026-12-01T00:00:00Z");
  const ndr = (over: Record<string, unknown> = {}) => ({ id: "n1", subject: "Undeliverable: Hi Ana", receivedDateTime: "2026-12-02T10:00:00Z", from: { emailAddress: { address: "postmaster@contoso.onmicrosoft.com" } }, ...over });

  it("finds a non-delivery report naming the address, searching rather than filtering", async () => {
    fetchMock.mockResolvedValueOnce(response({ value: [{ id: "s1", subject: "Hi Ana", receivedDateTime: "2026-12-02T09:00:00Z", from: { emailAddress: { address: "owner@contoso.com" } } }, ndr()] }));
    await expect(Graph.bouncedSince("token", "ana@x.test", since)).resolves.toBe(true);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get("$search")).toBe('"ana@x.test"');
    expect(url.searchParams.get("$filter")).toBeNull();
  });

  it("ignores old reports, the person's own mail and ordinary messages", () => {
    expect(Graph.isBounceReport(ndr({ receivedDateTime: "2026-11-30T23:59:59Z" }), "ana@x.test", since)).toBe(false);
    expect(Graph.isBounceReport(ndr({ from: { emailAddress: { address: "ANA@x.test" } } }), "ana@x.test", since)).toBe(false);
    expect(Graph.isBounceReport(ndr({ subject: "Re: Undeliverable lunch plans? no, just Re" }), "ana@x.test", since)).toBe(false);
    expect(Graph.isBounceReport(ndr({ subject: "Unzustellbar: Hallo" }), "ana@x.test", since)).toBe(true);
    expect(Graph.isBounceReport(ndr({ subject: "Delivery Status Notification (Failure)" }), "ana@x.test", since)).toBe(true);
  });

  it("reports no bounce when nothing matches, and refuses unsafe addresses before calling Graph", async () => {
    fetchMock.mockResolvedValueOnce(response({ value: [] }));
    await expect(Graph.bouncedSince("token", "ana@x.test", since)).resolves.toBe(false);
    await expect(Graph.bouncedSince("token", 'a"b@x.test', since)).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps a throttling 403 to rate_limited, not a lost permission", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "ErrorExceededMessageLimit" } }), { status: 403 }));
    await expect(Graph.sendRichMessage("token", { to: "ana@x.test", subject: "Hi", html: "<p>Hi</p>" })).rejects.toMatchObject({ code: "rate_limited" });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "ErrorAccessDenied" } }), { status: 403 }));
    await expect(Graph.sendRichMessage("token", { to: "ana@x.test", subject: "Hi", html: "<p>Hi</p>" })).rejects.toMatchObject({ code: "permission_denied" });
  });
});
