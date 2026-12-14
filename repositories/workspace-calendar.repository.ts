import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import type { CalendarEventDTO } from "@/models/calendar-integration";

type Row = { data: CalendarEventDTO };

export class WorkspaceCalendarRepository {
    static async list(workspaceId: string, from: string, to: string) {
        // One-day margin keeps date-only events independent of the viewer's UTC offset.
        const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
            SELECT "data" FROM "WorkspaceCalendarEvent"
            WHERE "workspaceId" = ${workspaceId}
              AND "startAt" < ${new Date(Date.parse(to) + 86400000)}
              AND "endAt" > ${new Date(Date.parse(from) - 86400000)}
            ORDER BY "startAt", "id"`);
        return rows.map((row) => row.data);
    }

    static async create(workspaceId: string, event: CalendarEventDTO) {
        await prisma.$executeRaw(Prisma.sql`
            INSERT INTO "WorkspaceCalendarEvent" ("id", "workspaceId", "data", "startAt", "endAt")
            VALUES (${event.id}, ${workspaceId}, ${JSON.stringify(event)}::jsonb, ${new Date(event.start)}, ${new Date(event.end)})`);
        return event;
    }

    static async patch(workspaceId: string, id: string, changes: Partial<CalendarEventDTO>) {
        // Merge only supplied fields in SQL: concurrent edits to different fields survive.
        const range = changes.start && changes.end
            ? Prisma.sql`, "startAt" = ${new Date(changes.start)}, "endAt" = ${new Date(changes.end)}`
            : Prisma.empty;
        const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
            UPDATE "WorkspaceCalendarEvent"
            SET "data" = "data" || ${JSON.stringify(changes)}::jsonb, "updatedAt" = CURRENT_TIMESTAMP ${range}
            WHERE "workspaceId" = ${workspaceId} AND "id" = ${id}
            RETURNING "data"`);
        return rows[0]?.data ?? null;
    }

    static async delete(workspaceId: string, id: string) {
        const count = await prisma.$executeRaw(Prisma.sql`
            DELETE FROM "WorkspaceCalendarEvent" WHERE "workspaceId" = ${workspaceId} AND "id" = ${id}`);
        return count > 0;
    }
}
