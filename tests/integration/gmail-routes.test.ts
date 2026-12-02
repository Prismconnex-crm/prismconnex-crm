import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { encryptSecret } from "@/lib/integrations/token-crypto";
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), complete: vi.fn(), status: vi.fn(), disconnect: vi.fn(), assertReady: vi.fn() }));
vi.mock("@/lib/auth/tenant", () => ({ resolveTenant: mocks.tenant }));
vi.mock("@/services/gmail-integration.service", () => ({ GmailIntegrationService: mocks }));
import { GET as callback } from "@/app/api/integrations/gmail/callback/route";
import { GET as status, DELETE as disconnect } from "@/app/api/integrations/gmail/route";
import { GET as connect } from "@/app/api/integrations/gmail/connect/route";
const key = "test-only-encryption-key-at-least-32-characters";
beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("GOOGLE_CLIENT_ID", "client"); vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", key); vi.stubEnv("APP_URL", "http://localhost:3000");
    mocks.tenant.mockResolvedValue({ userId: "user", workspaceId: "workspace" });
});
afterEach(() => vi.unstubAllEnvs());
function request(query = "state=nonce&code=code", payload = {}) {
    const sealed = encryptSecret(JSON.stringify({ state: "nonce", verifier: "verifier", userId: "user", workspaceId: "workspace", redirectUri: "http://localhost:3000/api/integrations/gmail/callback", issuedAt: Date.now(), ...payload }), key);
    return new NextRequest(`http://localhost:3000/api/integrations/gmail/callback?${query}`, { headers: { Cookie: `pcx_gmail_oauth=${sealed}` } });
}
it("binds successful callback to the initiating user and clears state", async () => {
    const response = await callback(request());
    expect(response.headers.get("location")).toContain("gmail_connected=1");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(mocks.complete).toHaveBeenCalledWith({ userId: "user", workspaceId: "workspace" }, expect.objectContaining({ code: "code", verifier: "verifier" }));
});
it.each([{ userId: "other" }, { workspaceId: "other" }])("rejects another user's or workspace's callback: %j", async (override) => {
    const response = await callback(request("state=nonce&code=code", override));
    expect(response.headers.get("location")).toContain("gmail_error=invalid_state");
    expect(mocks.complete).not.toHaveBeenCalled();
});
it("rejects state mismatch before exchanging credentials", async () => {
    const response = await callback(request("state=wrong&code=code"));
    expect(response.headers.get("location")).toContain("gmail_error=invalid_state");
    expect(mocks.complete).not.toHaveBeenCalled();
});
it("handles cancelled consent without saving", async () => {
    const response = await callback(request("state=nonce&error=access_denied"));
    expect(response.headers.get("location")).toContain("gmail_error=access_denied");
    expect(mocks.complete).not.toHaveBeenCalled();
});
it("requires authentication for status and disconnect", async () => {
    mocks.tenant.mockResolvedValue(null);
    expect((await status(new NextRequest("http://localhost:3000/api/integrations/gmail"))).status).toBe(401);
    expect((await disconnect(new NextRequest("http://localhost:3000/api/integrations/gmail", { method: "DELETE" }))).status).toBe(401);
    expect(mocks.disconnect).not.toHaveBeenCalled();
});
it("refuses to start OAuth when credentials are missing", async () => {
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    const response = await connect(new NextRequest("http://localhost:3000/api/integrations/gmail/connect"));
    expect(response.headers.get("location")).toContain("gmail_error=not_configured");
    expect(mocks.assertReady).not.toHaveBeenCalled();
});
it("uses the exact configured callback URI and binds the PKCE state cookie", async () => {
    const response = await connect(new NextRequest("http://localhost:3000/api/integrations/gmail/connect"));
    const location = new URL(response.headers.get("location")!);
    expect(location.origin).toBe("https://accounts.google.com");
    expect(location.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/integrations/gmail/callback");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=lax");
});
it("canonicalizes 127.0.0.1 before setting the localhost state cookie", async () => {
    const response = await connect(new NextRequest("http://127.0.0.1:3000/api/integrations/gmail/connect", { headers: { host: "127.0.0.1:3000" } }));
    expect(response.headers.get("location")).toBe("http://localhost:3000/api/integrations/gmail/connect");
    expect(response.headers.get("set-cookie")).toBeNull();
});
it("deletes only the authenticated Gmail connection on same-origin disconnect", async () => {
    const response = await disconnect(new NextRequest("http://localhost:3000/api/integrations/gmail", { method: "DELETE", headers: { origin: "http://localhost:3000" } }));
    expect(response.status).toBe(200);
    expect(mocks.disconnect).toHaveBeenCalledWith({ userId: "user", workspaceId: "workspace" });
});
it("rejects cross-origin disconnect", async () => {
    const response = await disconnect(new NextRequest("http://localhost:3000/api/integrations/gmail", { method: "DELETE", headers: { origin: "https://wrong.example" } }));
    expect(response.status).toBe(403); expect(mocks.disconnect).not.toHaveBeenCalled();
});
