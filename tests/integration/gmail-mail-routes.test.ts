import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), listMessages: vi.fn(), getMessage: vi.fn(), sendMessage: vi.fn(), replyMessage: vi.fn() }));
vi.mock("@/lib/auth/tenant", () => ({ resolveTenant: mocks.tenant }));
vi.mock("@/services/gmail-integration.service", () => ({ GmailIntegrationService: mocks }));
import { GET as list, POST as send } from "@/app/api/integrations/gmail/messages/route";
import { GET as read } from "@/app/api/integrations/gmail/messages/[id]/route";
import { POST as reply } from "@/app/api/integrations/gmail/messages/[id]/reply/route";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";
const tenant = { userId: "user", workspaceId: "workspace", email: "crm@example.com", role: "ADMIN" };
function request(body: unknown = { to: ["me@example.com"], subject: "Test", body: "Test message" }, origin = "http://localhost:3000") {
 return new NextRequest("http://localhost:3000/api/integrations/gmail/messages", { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("APP_URL", "http://localhost:3000"); mocks.tenant.mockResolvedValue(tenant); });
afterEach(() => vi.unstubAllEnvs());
it("requires authentication for every mail operation", async () => {
 mocks.tenant.mockResolvedValue(null);
 expect((await list(new NextRequest("http://localhost:3000/api/integrations/gmail/messages"))).status).toBe(401);
 expect((await read(request(), { params: { id: "abc123" } })).status).toBe(401);
 expect((await send(request())).status).toBe(401);
 expect((await reply(request({ body: "hello" }), { params: { id: "abc123" } })).status).toBe(401);
});
it("blocks cross-origin email sends and replies", async () => {
 expect((await send(request(undefined, "https://evil.example"))).status).toBe(403);
 expect((await reply(request({ body: "hello" }, "https://evil.example"), { params: { id: "abc123" } })).status).toBe(403);
 expect(mocks.sendMessage).not.toHaveBeenCalled(); expect(mocks.replyMessage).not.toHaveBeenCalled();
});
it("rejects invalid recipients before sending", async () => {
 expect((await send(request({ to: ["invalid"], subject: "Test", body: "Hello" }))).status).toBe(400);
 expect(mocks.sendMessage).not.toHaveBeenCalled();
});
it("uses only the authenticated tenant and disables caching", async () => {
 mocks.sendMessage.mockResolvedValue({ id: "sent123" });
 const response = await send(request({ to: ["me@example.com"], subject: "Test", body: "Hello", userId: "attacker" }));
 expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
 expect(mocks.sendMessage).toHaveBeenCalledWith(tenant, { to: ["me@example.com"], subject: "Test", body: "Hello" });
});
it("returns a safe rate-limit response with retry delay", async () => {
 mocks.listMessages.mockRejectedValue(new CalendarIntegrationError("rate_limited", "provider secret", 30));
 const response = await list(new NextRequest("http://localhost:3000/api/integrations/gmail/messages"));
 expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("30"); expect(await response.text()).not.toContain("provider secret");
});
