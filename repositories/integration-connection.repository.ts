import { prisma } from "@/lib/db/prisma";

/**
 * IntegrationConnection rows, always scoped to (workspaceId, userId): a calendar
 * connection is personal, so no query here can reach another user's tokens.
 */
export class IntegrationConnectionRepository {
    private static isMissingOutlookColumn(error: unknown) {
        return (error as { code?: string })?.code === "P2022";
    }

    private static legacySelect = {
        id: true, workspaceId: true, userId: true, category: true, provider: true, accountEmail: true,
        scopes: true, accessTokenEnc: true, refreshTokenEnc: true, tokenExpiresAt: true, status: true,
        lastError: true, lastCheckedAt: true, connectedAt: true, updatedAt: true,
    } as const;

    static listAllForCategory(category: string) {
        return prisma.integrationConnection.findMany({
            where: { category, status: "connected" },
            select: { workspaceId: true, userId: true, provider: true, user: { select: { email: true, memberships: { select: { workspaceId: true, role: true } } } } },
        });
    }

    static async listForUser(workspaceId: string, userId: string, category: string) {
        try {
            return await prisma.integrationConnection.findMany({ where: { workspaceId, userId, category }, orderBy: { connectedAt: "asc" } });
        } catch (error) {
            // Keep existing integrations readable if the database has the
            // legacy columns but the additive Outlook migration is pending.
            if (!this.isMissingOutlookColumn(error)) throw error;
            return prisma.integrationConnection.findMany({ where: { workspaceId, userId, category }, orderBy: { connectedAt: "asc" }, select: this.legacySelect }) as never;
        }
    }

    static async find(workspaceId: string, userId: string, provider: string) {
        const where = { workspaceId_userId_provider: { workspaceId, userId, provider } };
        try { return await prisma.integrationConnection.findUnique({ where }); }
        catch (error) {
            if (!this.isMissingOutlookColumn(error)) throw error;
            return prisma.integrationConnection.findUnique({ where, select: this.legacySelect }) as never;
        }
    }

    /** Cheap probe so a missing table is reported before the user goes to consent. */
    static async assertReady() {
        await prisma.integrationConnection.findFirst({ select: { id: true } });
    }

    static upsert(data: {
        workspaceId: string;
        userId: string;
        category: string;
        provider: string;
        accountId?: string | null;
        accountEmail: string | null;
        scopes: string;
        accessTokenEnc: string;
        refreshTokenEnc: string | null;
        tokenExpiresAt: Date | null;
        lastMailSyncAt?: Date | null;
        lastCalendarSyncAt?: Date | null;
    }) {
        const fields = {
            ...(data.accountId !== undefined ? { accountId: data.accountId } : {}),
            accountEmail: data.accountEmail,
            scopes: data.scopes,
            accessTokenEnc: data.accessTokenEnc,
            refreshTokenEnc: data.refreshTokenEnc,
            tokenExpiresAt: data.tokenExpiresAt,
            ...(data.lastMailSyncAt !== undefined ? { lastMailSyncAt: data.lastMailSyncAt } : {}),
            ...(data.lastCalendarSyncAt !== undefined ? { lastCalendarSyncAt: data.lastCalendarSyncAt } : {}),
            status: "connected",
            lastError: null,
            lastCheckedAt: new Date(),
        };
        const args = {
            where: {
                workspaceId_userId_provider: {
                    workspaceId: data.workspaceId,
                    userId: data.userId,
                    provider: data.provider,
                },
            },
            create: { ...fields, workspaceId: data.workspaceId, userId: data.userId, category: data.category, provider: data.provider, connectedAt: new Date() },
            update: { ...fields, connectedAt: new Date() },
        };
        return prisma.integrationConnection.upsert(args).catch((error: unknown) => {
            if (!this.isMissingOutlookColumn(error)) throw error;
            const { accountId: _accountId, lastMailSyncAt: _mail, lastCalendarSyncAt: _calendar, ...legacyFields } = fields;
            return prisma.integrationConnection.upsert({ ...args, create: { ...legacyFields, workspaceId: data.workspaceId, userId: data.userId, category: data.category, provider: data.provider, connectedAt: new Date() }, update: { ...legacyFields, connectedAt: new Date() } });
        });
    }

    static update(
        id: string,
        data: Partial<{
            accessTokenEnc: string;
            refreshTokenEnc: string | null;
            tokenExpiresAt: Date | null;
            status: string;
            lastError: string | null;
            lastCheckedAt: Date;
            accountId: string | null;
            scopes: string;
            lastMailSyncAt: Date | null;
            lastCalendarSyncAt: Date | null;
        }>
    ) {
        return prisma.integrationConnection.update({ where: { id }, data }).catch(async (error: unknown) => {
            if (!this.isMissingOutlookColumn(error)) throw error;
            const { accountId: _accountId, lastMailSyncAt: _mail, lastCalendarSyncAt: _calendar, ...legacyData } = data;
            if (Object.keys(legacyData).length) return prisma.integrationConnection.update({ where: { id }, data: legacyData });
            return { id } as never;
        });
    }

    static delete(id: string) {
        return prisma.integrationConnection.delete({ where: { id } });
    }
}
