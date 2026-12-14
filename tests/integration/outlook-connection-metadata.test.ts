import { afterEach, describe, expect, it, vi } from "vitest";

const repository = vi.hoisted(() => ({ listForUser: vi.fn() }));

vi.mock("@/repositories/integration-connection.repository", () => ({
    IntegrationConnectionRepository: { listForUser: repository.listForUser },
}));

vi.mock("@/lib/audit/audit.service", () => ({
    AuditService: { log: vi.fn().mockResolvedValue(undefined) },
}));

const tenant = { userId: "user-1", email: "crm@example.com", workspaceId: "workspace-1", role: "ADMIN" } as never;

afterEach(() => {
    vi.restoreAllMocks();
    repository.listForUser.mockReset();
});

describe("Outlook connection metadata", () => {
    it("returns account identity and independent sync timestamps without token material", async () => {
        repository.listForUser.mockResolvedValueOnce([
            {
                id: "connection-1",
                workspaceId: "workspace-1",
                userId: "user-1",
                category: "calendar",
                provider: "outlook",
                accountId: "microsoft-account-1",
                accountEmail: "owner@outlook.com",
                scopes: "User.Read Calendars.ReadWrite Mail.Read",
                accessTokenEnc: "encrypted-access-token",
                refreshTokenEnc: "encrypted-refresh-token",
                tokenExpiresAt: null,
                status: "disconnected",
                lastError: null,
                connectedAt: new Date("2026-11-01T12:00:00.000Z"),
                lastCheckedAt: null,
                lastMailSyncAt: new Date("2026-11-13T09:00:00.000Z"),
                lastCalendarSyncAt: new Date("2026-11-14T10:00:00.000Z"),
            },
        ]);

        const { CalendarIntegrationService } = await import("@/services/calendar-integration.service");
        const status = await CalendarIntegrationService.status(tenant);
        const connection = status.connections.find((candidate) => candidate.provider === "outlook");

        expect(connection).toMatchObject({
            provider: "outlook",
            accountId: "microsoft-account-1",
            accountEmail: "owner@outlook.com",
            status: "disconnected",
            lastMailSyncAt: "2026-11-13T09:00:00.000Z",
            lastCalendarSyncAt: "2026-11-14T10:00:00.000Z",
        });
        expect(JSON.stringify(status)).not.toContain("encrypted-access-token");
        expect(JSON.stringify(status)).not.toContain("encrypted-refresh-token");
    });
});
