import { afterEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
    integrationConnection: { upsert: vi.fn() },
}));

vi.mock("@/lib/db/prisma", () => ({ prisma }));

afterEach(() => {
    prisma.integrationConnection.upsert.mockReset();
});

describe("IntegrationConnectionRepository.upsert metadata", () => {
    it("saves Microsoft identity and mail/calendar sync timestamps", async () => {
        const { IntegrationConnectionRepository } = await import("@/repositories/integration-connection.repository");
        const data = {
            workspaceId: "workspace-1",
            userId: "user-1",
            category: "calendar",
            provider: "outlook",
            accountId: "account-1",
            accountEmail: "owner@outlook.com",
            scopes: "User.Read Mail.Read",
            accessTokenEnc: "encrypted-access",
            refreshTokenEnc: "encrypted-refresh",
            tokenExpiresAt: new Date("2026-11-14T12:00:00.000Z"),
            lastMailSyncAt: new Date("2026-11-13T09:00:00.000Z"),
            lastCalendarSyncAt: new Date("2026-11-14T10:00:00.000Z"),
        };
        prisma.integrationConnection.upsert.mockResolvedValueOnce({});

        await IntegrationConnectionRepository.upsert(data);

        const args = prisma.integrationConnection.upsert.mock.calls[0][0];
        expect(args.create).toMatchObject({
            accountId: "account-1",
            lastMailSyncAt: new Date("2026-11-13T09:00:00.000Z"),
            lastCalendarSyncAt: new Date("2026-11-14T10:00:00.000Z"),
        });
        expect(args.update).toMatchObject({
            accountId: "account-1",
            lastMailSyncAt: new Date("2026-11-13T09:00:00.000Z"),
            lastCalendarSyncAt: new Date("2026-11-14T10:00:00.000Z"),
        });
        expect(args.where.workspaceId_userId_provider).toEqual({
            workspaceId: "workspace-1",
            userId: "user-1",
            provider: "outlook",
        });
    });

    it("preserves saved identity and sync timestamps when existing calendar code omits them", async () => {
        const { IntegrationConnectionRepository } = await import("@/repositories/integration-connection.repository");
        prisma.integrationConnection.upsert.mockResolvedValueOnce({});

        await IntegrationConnectionRepository.upsert({
            workspaceId: "workspace-1",
            userId: "user-1",
            category: "calendar",
            provider: "microsoft365",
            accountEmail: "owner@company.test",
            scopes: "Calendars.ReadWrite",
            accessTokenEnc: "encrypted-access",
            refreshTokenEnc: "encrypted-refresh",
            tokenExpiresAt: null,
        });

        const args = prisma.integrationConnection.upsert.mock.calls[0][0];
        expect(args.update).not.toHaveProperty("accountId");
        expect(args.update).not.toHaveProperty("lastMailSyncAt");
        expect(args.update).not.toHaveProperty("lastCalendarSyncAt");
    });

    it("falls back to the existing Microsoft connection columns until the additive migration is deployed", async () => {
        const { IntegrationConnectionRepository } = await import("@/repositories/integration-connection.repository");
        prisma.integrationConnection.upsert.mockRejectedValueOnce({ code: "P2022" }).mockResolvedValueOnce({ id: "connection-1" });
        await IntegrationConnectionRepository.upsert({
            workspaceId: "workspace-1", userId: "user-1", category: "calendar", provider: "outlook",
            accountId: "account-1", accountEmail: "owner@outlook.com", scopes: "User.Read Calendars.ReadWrite",
            accessTokenEnc: "encrypted-access", refreshTokenEnc: "encrypted-refresh", tokenExpiresAt: null,
        });
        const fallback = prisma.integrationConnection.upsert.mock.calls[1][0];
        expect(fallback.create).not.toHaveProperty("accountId");
        expect(fallback.update).not.toHaveProperty("accountId");
        expect(fallback.update).toMatchObject({ scopes: "User.Read Calendars.ReadWrite", accessTokenEnc: "encrypted-access" });
    });
});
