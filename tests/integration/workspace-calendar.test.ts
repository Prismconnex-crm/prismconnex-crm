import { beforeEach, describe, expect, it, vi } from "vitest";
const repo = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock("@/repositories/workspace-calendar.repository", () => ({ WorkspaceCalendarRepository: repo }));
import { WorkspaceCalendarService } from "@/services/workspace-calendar.service";
const tenant = { workspaceId: "workspace-a", userId: "user-a", email: "a@example.com", role: "ADMIN" };
const input = { title: "Planning", start: "2026-11-27", end: "2026-11-28" };
beforeEach(() => vi.clearAllMocks());
describe("shared workspace calendar", () => {
    it("lists by workspace, not user, so other members share events", async () => {
        repo.list.mockResolvedValue([]);
        await WorkspaceCalendarService.list({ ...tenant, userId: "another-member", role: "VIEWER" }, input.start, input.end);
        expect(repo.list).toHaveBeenCalledWith("workspace-a", input.start, input.end);
    });
    it("records all-day events without changing dates and scopes the insert", async () => {
        repo.create.mockImplementation(async (_workspace, event) => event);
        const event = await WorkspaceCalendarService.create(tenant, input);
        expect(event).toMatchObject({ calendarId: "workspace", title: "Planning", start: input.start, end: input.end, allDay: true, organizerEmail: tenant.email });
        expect(repo.create.mock.calls[0][0]).toBe("workspace-a");
    });
    it("denies viewer mutations before touching storage", async () => {
        const viewer = { ...tenant, role: "VIEWER" };
        await expect(WorkspaceCalendarService.create(viewer, input)).rejects.toMatchObject({ statusCode: 403 });
        await expect(WorkspaceCalendarService.update(viewer, "event", { title: "Changed" })).rejects.toMatchObject({ statusCode: 403 });
        await expect(WorkspaceCalendarService.delete(viewer, "event")).rejects.toMatchObject({ statusCode: 403 });
        expect(repo.create).not.toHaveBeenCalled();
        expect(repo.patch).not.toHaveBeenCalled();
        expect(repo.delete).not.toHaveBeenCalled();
    });
    it("scopes updates and deletes and returns not found for inaccessible IDs", async () => {
        repo.patch.mockResolvedValue(null);
        repo.delete.mockResolvedValue(false);
        await expect(WorkspaceCalendarService.update(tenant, "foreign-event", { title: "Changed" })).rejects.toMatchObject({ statusCode: 404 });
        await expect(WorkspaceCalendarService.delete(tenant, "foreign-event")).rejects.toMatchObject({ statusCode: 404 });
        expect(repo.patch).toHaveBeenCalledWith("workspace-a", "foreign-event", { title: "Changed" });
        expect(repo.delete).toHaveBeenCalledWith("workspace-a", "foreign-event");
    });
    it("rejects invalid ranges and unsupported video creation", async () => {
        await expect(WorkspaceCalendarService.create(tenant, { ...input, end: input.start })).rejects.toBeDefined();
        await expect(WorkspaceCalendarService.update(tenant, "event", { start: input.start })).rejects.toBeDefined();
        await expect(WorkspaceCalendarService.create(tenant, { ...input, addMeetLink: true })).rejects.toMatchObject({ statusCode: 400 });
        expect(repo.create).not.toHaveBeenCalled();
    });
});
