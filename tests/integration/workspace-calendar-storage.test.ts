import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { CalendarEventDTO } from "@/models/calendar-integration";

// Explicitly opt in: runs the real repository SQL in a transaction that is
// always rolled back. No real workspace or existing event is modified.
const state = vi.hoisted(() => ({ client: null as any }));
vi.mock("@/lib/db/prisma", () => ({ prisma: {
    $queryRaw: async (query: { text: string; values: unknown[] }) => (await state.client.query(query.text, query.values)).rows,
    $executeRaw: async (query: { text: string; values: unknown[] }) => (await state.client.query(query.text, query.values)).rowCount,
} }));
import { WorkspaceCalendarRepository as repository } from "@/repositories/workspace-calendar.repository";

describe.skipIf(process.env.RUN_WORKSPACE_CALENDAR_DB_TEST !== "1")("workspace calendar database isolation", () => {
    const workspaceA = randomUUID(), workspaceB = randomUUID();
    const event: CalendarEventDTO = {
        id: randomUUID(), calendarId: "workspace", title: "Temporary verification event",
        start: "2026-11-27", end: "2026-11-28", allDay: true,
        description: "Keep this field", location: null, organizerEmail: "test@example.com",
        attendees: [], webLink: null, meetingUrl: null,
    };
    beforeAll(async () => {
        const { loadEnvConfig } = await import("@next/env");
        loadEnvConfig(process.cwd(), true);
        const { Client } = require("pg");
        state.client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 15000 });
        await state.client.connect();
        await state.client.query("BEGIN");
        await state.client.query('INSERT INTO "Workspace" (id,name) VALUES ($1,$3),($2,$3)', [workspaceA, workspaceB, "Calendar verification (rolled back)"]);
    });
    afterAll(async () => {
        if (state.client) {
            await state.client.query("ROLLBACK");
            await state.client.end();
        }
    });
    it("persists CRUD while isolating all reads and writes by workspace", async () => {
        await repository.create(workspaceA, event);
        expect(await repository.list(workspaceA, "2026-11-01", "2026-12-01")).toEqual([event]);
        expect(await repository.list(workspaceB, "2026-11-01", "2026-12-01")).toEqual([]);
        expect(await repository.patch(workspaceB, event.id, { title: "Wrong workspace" })).toBeNull();
        expect(await repository.delete(workspaceB, event.id)).toBe(false);
        expect(await repository.patch(workspaceA, event.id, { title: "Edited" })).toMatchObject({ title: "Edited", description: "Keep this field", start: event.start });
        await repository.patch(workspaceA, event.id, { start: "2027-01-01", end: "2027-01-02", allDay: true });
        expect(await repository.list(workspaceA, "2026-11-01", "2026-12-01")).toEqual([]);
        expect(await repository.list(workspaceA, "2027-01-01", "2027-01-31")).toHaveLength(1);
        expect(await repository.delete(workspaceA, event.id)).toBe(true);
        expect(await repository.list(workspaceA, "2027-01-01", "2027-01-31")).toEqual([]);
    });
});
