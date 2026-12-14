import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const repo = vi.hoisted(() => ({ find: vi.fn(), upsert: vi.fn(), update: vi.fn(), delete: vi.fn(), assertReady: vi.fn() }));
vi.mock("@/repositories/integration-connection.repository", () => ({ IntegrationConnectionRepository: repo }));
import { GmailIntegrationService } from "@/services/gmail-integration.service";
import { GMAIL_SCOPE } from "@/lib/integrations/gmail/oauth";
import { decryptSecret, encryptSecret } from "@/lib/integrations/token-crypto";
const tenant = { userId: "user", workspaceId: "workspace", email: "crm@example.com", role: "ADMIN" } as const;
const key = "test-only-encryption-key-at-least-32-characters";
beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("GOOGLE_CLIENT_ID", "client"); vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret"); vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", key);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("Gmail connections", () => {
    it("returns confirmed send success even when status bookkeeping fails", async () => {
        repo.find.mockResolvedValue({ id: "gmail-row", accountEmail: "owner@gmail.com", scopes: GMAIL_SCOPE, status: "connected", accessTokenEnc: encryptSecret("valid", key), tokenExpiresAt: new Date(Date.now() + 3600000) });
        repo.update.mockRejectedValueOnce(new Error("database unavailable"));
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: "sent123", threadId: "thread" })));
        await expect(GmailIntegrationService.sendMessage(tenant, { to: ["me@example.com"], subject: "hello", body: "hi" })).resolves.toMatchObject({ id: "sent123" });
    });
    it("sets the MIME sender from the stored Gmail identity", async () => {
        repo.find.mockResolvedValue({ id: "gmail-row", accountEmail: "owner@gmail.com", scopes: GMAIL_SCOPE, status: "connected", accessTokenEnc: encryptSecret("valid", key), tokenExpiresAt: new Date(Date.now() + 3600000) });
        const fetcher = vi.fn().mockResolvedValue(Response.json({ id: "sent123", threadId: "thread" })); vi.stubGlobal("fetch", fetcher);
        await GmailIntegrationService.sendMessage(tenant, { to: ["me@example.com"], subject: "hello", body: "hi" });
        const raw = Buffer.from(JSON.parse(fetcher.mock.calls[0][1].body).raw, "base64url").toString();
        expect(raw).toContain("From: owner@gmail.com\r\n"); expect(raw).toMatch(/Date: .+ GMT/);
    });
    it("refreshes an expired token before reading and stores only encrypted credentials", async () => {
        repo.find.mockResolvedValue({ id: "gmail-row", scopes: GMAIL_SCOPE, status: "connected", accessTokenEnc: encryptSecret("old", key), refreshTokenEnc: encryptSecret("refresh", key), tokenExpiresAt: new Date(0) });
        const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ access_token: "fresh", expires_in: 3600 })).mockResolvedValueOnce(Response.json({ messages: [] }));
        vi.stubGlobal("fetch", fetcher);
        await expect(GmailIntegrationService.listMessages(tenant, { folder: "inbox" })).resolves.toEqual({ messages: [], nextPageToken: null });
        expect(fetcher.mock.calls[1][1].headers.Authorization).toBe("Bearer fresh");
        expect(decryptSecret(repo.update.mock.calls[0][1].accessTokenEnc, key)).toBe("fresh");
    });
    it("refreshes once after a rejected access token", async () => {
        repo.find.mockResolvedValue({ id: "gmail-row", scopes: GMAIL_SCOPE, status: "connected", accessTokenEnc: encryptSecret("old", key), refreshTokenEnc: encryptSecret("refresh", key), tokenExpiresAt: new Date(Date.now() + 3600000) });
        const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(Response.json({ access_token: "fresh", expires_in: 3600 })).mockResolvedValueOnce(Response.json({ messages: [] }));
        vi.stubGlobal("fetch", fetcher);
        await expect(GmailIntegrationService.listMessages(tenant, { folder: "inbox" })).resolves.toMatchObject({ messages: [] });
        expect(fetcher).toHaveBeenCalledTimes(3);
    });
    it("requires reconnect for a legacy label-only grant", async () => {
        repo.find.mockResolvedValue({ id: "gmail-row", scopes: "https://www.googleapis.com/auth/gmail.labels", status: "connected" });
        const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
        await expect(GmailIntegrationService.listMessages(tenant, { folder: "inbox" })).rejects.toMatchObject({ code: "permission_denied" });
        expect(fetcher).not.toHaveBeenCalled();
    });
    it("marks revoked refresh tokens expired without exposing the refresh token", async () => {
        repo.find.mockResolvedValue({ id: "gmail-row", scopes: GMAIL_SCOPE, status: "connected", accessTokenEnc: encryptSecret("old", key), refreshTokenEnc: encryptSecret("refresh", key), tokenExpiresAt: new Date(0) });
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "invalid_grant" }, { status: 400 })));
        await expect(GmailIntegrationService.listMessages(tenant, { folder: "inbox" })).rejects.toMatchObject({ code: "token_expired" });
        expect(repo.update).toHaveBeenCalledWith("gmail-row", expect.objectContaining({ status: "expired", lastError: "token_expired" }));
    });
    it("verifies and encrypts tokens in a Gmail-only record", async () => {
        vi.stubGlobal("fetch", vi.fn()
            .mockResolvedValueOnce(Response.json({ access_token: "access", refresh_token: "refresh", scope: GMAIL_SCOPE, expires_in: 3600 }))
            .mockResolvedValueOnce(Response.json({ labels: [] }))
            .mockResolvedValueOnce(Response.json({ email: "me@gmail.com", email_verified: true })));
        await GmailIntegrationService.complete(tenant, { code: "code", verifier: "verifier", redirectUri: "http://localhost/callback" });
        const saved = repo.upsert.mock.calls[0][0];
        expect(saved).toMatchObject({ workspaceId: "workspace", userId: "user", provider: "gmail", category: "email", accountEmail: "me@gmail.com" });
        expect(decryptSecret(saved.accessTokenEnc, key)).toBe("access");
        expect(decryptSecret(saved.refreshTokenEnc, key)).toBe("refresh");
    });
    it("does not save a grant without Gmail permission", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "access", scope: "openid email" })));
        await expect(GmailIntegrationService.complete(tenant, { code: "code", verifier: "verifier", redirectUri: "http://localhost/callback" })).rejects.toMatchObject({ code: "permission_denied" });
        expect(repo.upsert).not.toHaveBeenCalled();
    });
    it.each(["me@gmail.com", "different@gmail.com"])("preserves a missing refresh token only for the same account (%s)", async (previousEmail) => {
        const previous = encryptSecret("old-refresh", key);
        repo.find.mockResolvedValue({ accountEmail: previousEmail, refreshTokenEnc: previous });
        vi.stubGlobal("fetch", vi.fn()
            .mockResolvedValueOnce(Response.json({ access_token: "access", scope: GMAIL_SCOPE }))
            .mockResolvedValueOnce(Response.json({ labels: [] }))
            .mockResolvedValueOnce(Response.json({ email: "me@gmail.com", email_verified: true })));
        await GmailIntegrationService.complete(tenant, { code: "code", verifier: "verifier", redirectUri: "http://localhost/callback" });
        expect(repo.upsert.mock.calls[0][0].refreshTokenEnc).toBe(previousEmail === "me@gmail.com" ? previous : null);
    });
    it("keeps existing credentials when mailbox verification fails", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ access_token: "access", scope: GMAIL_SCOPE })).mockResolvedValueOnce(new Response("", { status: 403 })));
        await expect(GmailIntegrationService.complete(tenant, { code: "code", verifier: "verifier", redirectUri: "http://localhost/callback" })).rejects.toMatchObject({ code: "permission_denied" });
        expect(repo.upsert).not.toHaveBeenCalled();
    });
    it("disconnects only the caller's Gmail record without revoking Calendar's Google grant", async () => {
        repo.find.mockResolvedValue({ id: "gmail-row" });
        const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
        await GmailIntegrationService.disconnect(tenant);
        expect(repo.find).toHaveBeenCalledWith("workspace", "user", "gmail");
        expect(repo.delete).toHaveBeenCalledWith("gmail-row");
        expect(fetchMock).not.toHaveBeenCalled();
    });
    it("never returns encrypted credentials in status", async () => {
        repo.find.mockResolvedValue({ accountEmail: "me@gmail.com", status: "connected", lastError: null, connectedAt: new Date(), lastCheckedAt: null, accessTokenEnc: "secret", refreshTokenEnc: "secret" });
        const status = await GmailIntegrationService.status(tenant);
        expect(status.connection).not.toHaveProperty("accessTokenEnc");
        expect(status.connection).not.toHaveProperty("refreshTokenEnc");
    });
});
