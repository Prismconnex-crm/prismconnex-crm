import { beforeEach, describe, expect, it, vi } from "vitest";

const repository = vi.hoisted(() => ({
    recipient: vi.fn(), createIfAbsent: vi.fn(), list: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn(), delete: vi.fn(), clearAll: vi.fn(), preferenceFor: vi.fn(),
}));

vi.mock("@/repositories/notification.repository", () => ({ NotificationRepository: repository }));

import { NotificationService } from "@/services/notification.service";
import { NotFoundError } from "@/lib/http/errors";
import type { TenantContext } from "@/lib/auth/tenant";

const tenant: TenantContext = { userId: "actor-1", email: "actor@example.test", workspaceId: "workspace-1", role: "ADMIN" };
const preferences = { notifyEmail: true, notifyPush: true, notifyNewLead: true, notifyTask: true, notifySystem: true, notifyMeeting: true, notifyMessage: true };
const event = { recipientId: "recipient-1", type: "lead.assigned" as const, eventKey: "lead:lead-1:assigned:recipient-1", title: "Lead assigned", href: "/app/leads" };

beforeEach(() => {
    vi.clearAllMocks();
    repository.recipient.mockResolvedValue({ id: "recipient-1", email: "person@example.test", supabaseUserId: null, preferences });
    repository.preferenceFor.mockImplementation((type: string) => type.startsWith("lead.") ? "notifyNewLead" : type.startsWith("message.") ? "notifyMessage" : type.startsWith("task.") ? "notifyTask" : type.startsWith("meeting.") ? "notifyMeeting" : "notifySystem");
    repository.createIfAbsent.mockResolvedValue({ id: "n-1", type: event.type, title: event.title, description: null, href: event.href, readAt: null, createdAt: "2026-11-13T00:00:00.000Z" });
});

describe("NotificationService", () => {
    it('clears only the current recipient and workspace, then returns the refreshed feed', async()=>{
        repository.list.mockResolvedValue({notifications:[],unreadCount:0});
        expect(await NotificationService.clearAll(tenant)).toEqual({notifications:[],unreadCount:0});
        expect(repository.clearAll).toHaveBeenCalledWith(tenant.workspaceId,tenant.userId);
    });
    it("stores an event only for an active workspace recipient", async () => {
        await expect(NotificationService.create(tenant, event)).resolves.toMatchObject({ id: "n-1" });
        expect(repository.recipient).toHaveBeenCalledWith("workspace-1", "recipient-1");
        expect(repository.createIfAbsent).toHaveBeenCalledWith("workspace-1", "actor-1", event);
    });

    it("rejects a recipient outside the active workspace", async () => {
        repository.recipient.mockResolvedValue(null);
        await expect(NotificationService.create(tenant, event)).rejects.toBeInstanceOf(NotFoundError);
        expect(repository.createIfAbsent).not.toHaveBeenCalled();
    });

    it("does not create a notification when that event category is disabled", async () => {
        repository.recipient.mockResolvedValue({ id: "recipient-1", email: "person@example.test", supabaseUserId: null, preferences: { ...preferences, notifyNewLead: false } });
        await expect(NotificationService.create(tenant, event)).resolves.toBeNull();
        expect(repository.createIfAbsent).not.toHaveBeenCalled();
    });

    it("does not duplicate a repeated event key", async () => {
        repository.createIfAbsent.mockResolvedValue(null);
        await expect(NotificationService.create(tenant, event)).resolves.toBeNull();
    });

    it("marks a recipient notification as read within the active workspace", async () => {
        repository.markRead.mockResolvedValue({ count: 1 });
        repository.list.mockResolvedValue({ notifications: [], unreadCount: 0 });
        await NotificationService.markRead(tenant, "n-1", true);
        expect(repository.markRead).toHaveBeenCalledWith("workspace-1", "actor-1", "n-1", true);
    });

    it("does not allow marking another user's notification as read", async () => {
        repository.markRead.mockResolvedValue({ count: 0 });
        await expect(NotificationService.markRead(tenant, "private-n", true)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("marks all current user's notifications read and deletes only their own item", async () => {
        repository.markAllRead.mockResolvedValue({ count: 2 });
        repository.delete.mockResolvedValue({ count: 1 });
        repository.list.mockResolvedValue({ notifications: [], unreadCount: 0 });
        await NotificationService.markAllRead(tenant);
        await NotificationService.delete(tenant, "n-1");
        expect(repository.markAllRead).toHaveBeenCalledWith("workspace-1", "actor-1");
        expect(repository.delete).toHaveBeenCalledWith("workspace-1", "actor-1", "n-1");
    });
});
