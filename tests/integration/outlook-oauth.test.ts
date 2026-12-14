import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "k".repeat(40);
const fetchMock = vi.fn();
const repository = vi.hoisted(() => ({ find: vi.fn(), upsert: vi.fn() }));

vi.mock("@/repositories/integration-connection.repository", () => ({
    IntegrationConnectionRepository: repository,
}));

vi.mock("@/lib/audit/audit.service", () => ({
    AuditService: { log: vi.fn().mockResolvedValue(undefined) },
}));

beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("MICROSOFT_CLIENT_ID", "client-id");
    vi.stubEnv("MICROSOFT_CLIENT_SECRET", "server-secret");
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", KEY);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fetchMock.mockReset();
});

function microsoftState(overrides: Record<string, unknown> = {}) {
    return {
        state: "state-1",
        verifier: "verifier-1",
        provider: "outlook",
        userId: "user-1",
        workspaceId: "workspace-1",
        redirectUri: "http://localhost:3000/api/integrations/calendar/callback/microsoft",
        issuedAt: Date.now(),
        capability: "mail.read",
        requestedScopes: "openid email profile offline_access User.Read Mail.Read",
        ...overrides,
    };
}

describe("Microsoft Outlook OAuth capabilities", () => {
    it("requests only Mail.Read for first mailbox access and preserves previously granted scopes", async () => {
        const { buildCalendarAuthorizeUrl } = await import("@/lib/integrations/calendar/providers");
        const url = new URL(
            buildCalendarAuthorizeUrl({
                provider: "outlook",
                clientId: "client-1",
                redirectUri: "http://localhost:3000/api/integrations/calendar/callback/microsoft",
                state: "state-1",
                codeChallenge: "challenge-1",
                capability: "mail.read" as never,
                grantedScopes: "openid email profile offline_access User.Read Calendars.ReadWrite",
            })
        );
        const scopes = (url.searchParams.get("scope") ?? "").split(/\s+/);

        expect(scopes).toContain("Mail.Read");
        expect(scopes).toContain("Calendars.ReadWrite");
        expect(scopes).toContain("offline_access");
        expect(scopes).not.toContain("Mail.Send");
        expect(scopes).not.toContain("Mail.ReadWrite");
    });

    it("requests Mail.Send incrementally without requesting Mail.ReadWrite", async () => {
        const { buildCalendarAuthorizeUrl } = await import("@/lib/integrations/calendar/providers");
        const url = new URL(buildCalendarAuthorizeUrl({
            provider: "microsoft365", clientId: "client-1", redirectUri: "https://crm.test/callback",
            state: "state-1", codeChallenge: "challenge-1", capability: "mail.send",
            grantedScopes: "openid email profile offline_access User.Read Calendars.ReadWrite Mail.Read",
        }));
        const scopes = (url.searchParams.get("scope") ?? "").split(/\s+/);
        expect(scopes).toContain("Mail.Send");
        expect(scopes).toContain("Mail.Read");
        expect(scopes).toContain("Calendars.ReadWrite");
        expect(scopes).not.toContain("Mail.ReadWrite");
    });

    it("rejects a sealed OAuth state with an unsupported permission capability", async () => {
        const { openState, sealState } = await import("@/lib/integrations/calendar/oauth");
        const sealed = sealState(microsoftState({ capability: "mail.delete" }) as never, KEY);

        expect(() => openState(sealed, KEY)).toThrowError(expect.objectContaining({ code: "invalid_state" }));
    });

    it("defaults a valid legacy state to calendar authorization", async () => {
        const { openState, sealState } = await import("@/lib/integrations/calendar/oauth");
        const { capability: _capability, requestedScopes: _requestedScopes, ...legacyPayload } = microsoftState();
        const sealed = sealState(legacyPayload as never, KEY);

        expect(openState(sealed, KEY)).toMatchObject({ capability: "calendar" });
    });

    it("refreshes a Microsoft token using all stored granted scopes", async () => {
        const { refreshAccessToken } = await import("@/lib/integrations/calendar/oauth");
        fetchMock.mockResolvedValueOnce(
            new Response(JSON.stringify({ access_token: "new-token", expires_in: 3600 }), { status: 200 })
        );
        const grantedScopes = "openid email profile offline_access User.Read Calendars.ReadWrite Mail.Read Mail.Send";

        await refreshAccessToken("outlook", "refresh-token", grantedScopes);

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe("https://login.microsoftonline.com/consumers/oauth2/v2.0/token");
        expect(new URLSearchParams(init.body).get("scope")).toBe(grantedScopes);
    });

    it("verifies the Microsoft account ID and email with a server-side Graph /me request", async () => {
        const oauth = await import("@/lib/integrations/calendar/oauth");
        expect(oauth).toHaveProperty("verifyMicrosoftAccount");
        const verifyMicrosoftAccount = (oauth as Record<string, unknown>).verifyMicrosoftAccount as (
            token: string
        ) => Promise<{ accountId: string; accountEmail: string | null }>;
        fetchMock.mockResolvedValueOnce(
            new Response(JSON.stringify({ id: "microsoft-id", mail: null, userPrincipalName: "owner@outlook.com" }), {
                status: 200,
            })
        );

        await expect(verifyMicrosoftAccount("access-token")).resolves.toEqual({
            accountId: "microsoft-id",
            accountEmail: "owner@outlook.com",
        });
        expect(fetchMock.mock.calls[0][0]).toBe("https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName");
        expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer access-token");
    });

    it("does not replace an active connection when consent returns a different Microsoft account", async () => {
        const { CalendarIntegrationService } = await import("@/services/calendar-integration.service");
        repository.find.mockResolvedValueOnce({
            id: "connection-1",
            accountId: "existing-account-id",
            accountEmail: "existing@outlook.com",
            refreshTokenEnc: "encrypted-existing-refresh",
            status: "connected",
        });
        fetchMock
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        access_token: "new-access-token",
                        refresh_token: "new-refresh-token",
                        expires_in: 3600,
                        scope: "openid email profile offline_access User.Read Calendars.ReadWrite",
                    }),
                    { status: 200 }
                )
            )
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ id: "different-account-id", mail: "other@outlook.com" }), { status: 200 })
            )
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ owner: { address: "other@outlook.com" } }), { status: 200 })
            );

        await expect(
            CalendarIntegrationService.completeConnection(
                { userId: "user-1", email: "crm@example.com", workspaceId: "workspace-1", role: "ADMIN" } as never,
                {
                    provider: "outlook",
                    code: "authorization-code",
                    verifier: "pkce-verifier",
                    redirectUri: "http://localhost:3000/api/integrations/calendar/callback/microsoft",
                    capability: "calendar",
                    requestedScopes: "openid email profile offline_access User.Read Calendars.ReadWrite",
                } as never
            )
        ).rejects.toMatchObject({ code: "account_mismatch" });

        expect(repository.upsert).not.toHaveBeenCalled();
    });
});
