import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db/prisma";

/**
 * Data access for contact-email reveals. Tenant-scoped by `workspaceId`, which
 * always comes from resolveTenant() — never from the request.
 *
 * Raw SQL rather than the generated model API so this works against a Prisma
 * client generated before the 20261205090000_contact_email_reveals migration.
 */

export type UnlockOutcome = "unlocked" | "already-unlocked" | "limit-reached";

export class ContactRevealRepository {
    static async findUnlockedHashes(workspaceId: string, hashes: string[]): Promise<Set<string>> {
        if (hashes.length === 0) return new Set();
        const rows = await prisma.$queryRaw<{ emailHash: string }[]>`
            SELECT "emailHash" FROM "UnlockedContact"
            WHERE "workspaceId" = ${workspaceId} AND "emailHash" IN (${Prisma.join(hashes)})`;
        return new Set(rows.map((row) => row.emailHash));
    }

    static async freeRevealsUsed(workspaceId: string): Promise<number> {
        const rows = await prisma.$queryRaw<{ used: number }[]>`
            SELECT "freeRevealsUsed" AS used FROM "WorkspaceCredit" WHERE "workspaceId" = ${workspaceId}`;
        return rows[0]?.used ?? 0;
    }

    /**
     * Spends one free reveal and records the unlock, atomically.
     *
     * The counter only moves through `UPDATE ... WHERE "freeRevealsUsed" < limit`,
     * a single statement Postgres row-locks, so N concurrent clicks with one
     * reveal left produce exactly one success. The unlock insert is in the same
     * transaction: if it conflicts (the same address revealed concurrently)
     * the increment rolls back with it, so nobody pays twice for one address.
     */
    static async spendFreeReveal(params: {
        workspaceId: string;
        userId: string | null;
        emailHash: string;
        limit: number;
    }): Promise<UnlockOutcome> {
        const { workspaceId, userId, emailHash, limit } = params;
        try {
            return await prisma.$transaction(async (tx) => {
                const existing = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id FROM "UnlockedContact"
                    WHERE "workspaceId" = ${workspaceId} AND "emailHash" = ${emailHash}`;
                if (existing.length) return "already-unlocked" as const;

                const spent = await tx.$executeRaw`
                    UPDATE "WorkspaceCredit" SET "freeRevealsUsed" = "freeRevealsUsed" + 1, "updatedAt" = now()
                    WHERE "workspaceId" = ${workspaceId} AND "freeRevealsUsed" < ${limit}`;
                if (spent !== 1) return "limit-reached" as const;

                await tx.$executeRaw`
                    INSERT INTO "UnlockedContact" (id, "workspaceId", "userId", "emailHash")
                    VALUES (${randomUUID()}, ${workspaceId}, ${userId}, ${emailHash})`;
                return "unlocked" as const;
            });
        } catch (error) {
            // 23505 unique_violation: a concurrent request unlocked this address
            // first; the whole transaction (and its increment) rolled back.
            if (isUniqueViolation(error)) return "already-unlocked";
            throw error;
        }
    }

    /** Records an unlock without spending (paid plans), so it survives a downgrade. */
    static async recordUnlock(workspaceId: string, userId: string | null, emailHash: string) {
        await prisma.$executeRaw`
            INSERT INTO "UnlockedContact" (id, "workspaceId", "userId", "emailHash")
            VALUES (${randomUUID()}, ${workspaceId}, ${userId}, ${emailHash})
            ON CONFLICT ("workspaceId", "emailHash") DO NOTHING`;
    }
}

function isUniqueViolation(error: unknown): boolean {
    const e = error as { code?: string; meta?: { code?: string }; message?: string } | null;
    return e?.code === "P2002" || e?.meta?.code === "23505" || /23505|unique constraint/i.test(e?.message ?? "");
}
