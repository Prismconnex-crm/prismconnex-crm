import { afterEach, expect, it, vi } from "vitest";
import * as Api from "@/lib/integrations/gmail/api";
import { buildGmailAuthorizeUrl, gmailRedirectUri } from "@/lib/integrations/gmail/oauth";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const encoded = (value: string) => Buffer.from(value).toString("base64url");
const message = { id: "abc123", threadId: "def456", internalDate: "1700000000000", payload: { headers: [
  { name: "From", value: "Sender <sender@example.com>" }, { name: "Reply-To", value: "reply@example.com" },
  { name: "Subject", value: "Hello" }, { name: "Message-ID", value: "<original@example.com>" },
], mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: encoded("Hello 世界") } }, { mimeType: "text/html", body: { data: encoded("<p>Hello</p>") } }] } };

it("requests only identity, read and send permissions", () => {
 const url = new URL(buildGmailAuthorizeUrl({ clientId: "client", redirectUri: "http://localhost:3000/api/integrations/gmail/callback", state: "state", codeChallenge: "challenge" }));
 expect(url.searchParams.get("scope")?.split(" ")).toEqual(["openid", "email", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"]);
});
it("rejects a callback override pointing at another origin", () => {
 vi.stubEnv("GOOGLE_GMAIL_REDIRECT_URI", "https://wrong.example/api/integrations/gmail/callback");
 expect(() => gmailRedirectUri("http://localhost:3000")).toThrow();
});
it("reads nested MIME bodies and headers without returning provider internals", async () => {
 vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(message)));
 expect(await Api.getMessage("secret", "abc123")).toMatchObject({ id: "abc123", subject: "Hello", from: "Sender <sender@example.com>", text: "Hello 世界", html: "<p>Hello</p>" });
});
it("paginates sent search using Gmail parameters and metadata only", async () => {
 const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ messages: [{ id: "abc123" }], nextPageToken: "next" })).mockResolvedValueOnce(Response.json(message));
 vi.stubGlobal("fetch", fetcher);
 const result = await Api.listMessages("secret", { folder: "sent", search: "from:me", pageToken: "cursor" });
 expect(result.nextPageToken).toBe("next");
 const url = new URL(fetcher.mock.calls[0][0]);
 expect(url.searchParams.get("labelIds")).toBe("SENT"); expect(url.searchParams.get("q")).toBe("from:me"); expect(url.searchParams.get("pageToken")).toBe("cursor");
 expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("format")).toBe("metadata");
 expect(result.messages[0]).not.toHaveProperty("text");
});
it("replies to the original sender with RFC threading headers and UTF-8 MIME", async () => {
 const fetcher = vi.fn().mockResolvedValueOnce(Response.json(message)).mockResolvedValueOnce(Response.json({ id: "sent123", threadId: "def456" })); vi.stubGlobal("fetch", fetcher);
 await Api.replyMessage("secret", "abc123", { body: "Thanks 世界" }, "owner@gmail.com");
 const body = JSON.parse(fetcher.mock.calls[1][1].body); const raw = Buffer.from(body.raw, "base64url").toString();
 expect(body.threadId).toBe("def456"); expect(raw).toContain("To: reply@example.com"); expect(raw).toContain("In-Reply-To: <original@example.com>"); expect(raw).toContain("References: <original@example.com>"); expect(raw).toContain(Buffer.from("Thanks 世界").toString("base64"));
});
it("rejects recipient and subject header injection before contacting Google", async () => {
 const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
 await expect(Api.sendMessage("secret", { to: ["a@example.com\r\nBcc: bad@example.com"], subject: "hello", body: "Hi" }, "owner@gmail.com")).rejects.toThrow();
 await expect(Api.sendMessage("secret", { to: ["a@example.com"], subject: "hello\nBcc: bad@example.com", body: "Hi" }, "owner@gmail.com")).rejects.toThrow();
 expect(fetcher).not.toHaveBeenCalled();
});
it("parses a quoted display name without sending to an address inside the name", async () => {
 const original = structuredClone(message);
 original.payload.headers.find(h => h.name === "Reply-To")!.value = '"Support <wrong@example.com>" <right@example.com>';
 const fetcher = vi.fn().mockResolvedValueOnce(Response.json(original)).mockResolvedValueOnce(Response.json({ id: "sent123", threadId: "def456" })); vi.stubGlobal("fetch", fetcher);
 await Api.replyMessage("secret", "abc123", { body: "Hello" }, "owner@gmail.com");
 const raw = Buffer.from(JSON.parse(fetcher.mock.calls[1][1].body).raw, "base64url").toString();
 expect(raw).toContain("To: right@example.com"); expect(raw).not.toContain("wrong@example.com");
});
it("decodes RFC 2047 subjects for display and threaded replies", async () => {
 const original = structuredClone(message);
 original.payload.headers.find(h => h.name === "Subject")!.value = "=?UTF-8?B?SGVsbG8g5LiW55WM?=";
 const fetcher = vi.fn().mockResolvedValueOnce(Response.json(original)); vi.stubGlobal("fetch", fetcher);
 expect((await Api.getMessage("secret", "abc123")).subject).toBe("Hello 世界");
 fetcher.mockResolvedValueOnce(Response.json(original)).mockResolvedValueOnce(Response.json({ id: "sent123", threadId: "def456" }));
 await Api.replyMessage("secret", "abc123", { body: "Thanks" }, "owner@gmail.com");
 const sent = JSON.parse(fetcher.mock.calls[2][1].body);
 const raw = Buffer.from(sent.raw, "base64url").toString();
 const subject = raw.match(/^Subject: ([^\r\n]*(?:\r\n [^\r\n]*)*)/m)![1];
 const decoded = Array.from(subject.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)).map(match => Buffer.from(match[1], "base64").toString()).join("");
 expect(decoded).toBe("Re: Hello 世界"); expect(sent.threadId).toBe("def456");
});
it.each([[401,"token_expired"],[403,"permission_denied"],[404,"not_found"],[429,"rate_limited"],[500,"provider_api_failed"]])("maps HTTP %s without leaking provider payload", async (status, code) => {
 vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { message: "SECRET PROVIDER DATA" } }, { status: Number(status) })));
 await expect(Api.getMessage("secret", "abc123")).rejects.toMatchObject({ code, message: code });
});
