import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret, decryptSecret } from "@/lib/integrations/token-crypto";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";

const KEY = "a-secure-test-key-that-is-long-enough-000";
const repo = vi.hoisted(() => ({ find: vi.fn(), update: vi.fn(), listForUser: vi.fn() }));
const mail = vi.hoisted(() => ({ listMessages: vi.fn(), getMessage: vi.fn(), sendMessage: vi.fn(), replyToMessage: vi.fn() }));
const calendar = vi.hoisted(() => ({ listEvents: vi.fn() }));
vi.mock("@/repositories/integration-connection.repository", () => ({ IntegrationConnectionRepository: repo }));
vi.mock("@/lib/integrations/outlook/api", () => mail);
vi.mock("@/lib/integrations/calendar/api", () => calendar);

const tenant = { userId: "u1", workspaceId: "w1", email: "u1@example.com", role: "ADMIN" } as never;
function row(overrides: Record<string, unknown> = {}) {
  return { id: "connection-1", workspaceId: "w1", userId: "u1", provider: "outlook", category: "calendar", status: "connected", scopes: "openid email offline_access User.Read Calendars.ReadWrite Mail.Read Mail.Send", accessTokenEnc: encryptSecret("old-token", KEY), refreshTokenEnc: encryptSecret("refresh-token", KEY), tokenExpiresAt: new Date(Date.now() + 3600_000), accountId: "account-1", accountEmail: "user@outlook.com", lastMailSyncAt: null, lastCalendarSyncAt: null, ...overrides };
}
beforeEach(() => { vi.stubEnv("MICROSOFT_CLIENT_ID", "client-id"); vi.stubEnv("MICROSOFT_CLIENT_SECRET", "client-secret"); vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", KEY); repo.find.mockReset(); repo.update.mockReset().mockImplementation(async (_id, data) => ({ ...row(), ...data })); repo.listForUser.mockReset(); mail.listMessages.mockReset(); mail.getMessage.mockReset(); mail.sendMessage.mockReset(); mail.replyToMessage.mockReset(); calendar.listEvents.mockReset(); });
afterEach(() => vi.unstubAllEnvs());

describe("Outlook integration service", () => {
  it("scopes lookups to the current tenant and refuses mail access until Mail.Read is granted", async () => {
    repo.find.mockResolvedValue(row({ scopes: "openid User.Read Calendars.ReadWrite" }));
    const { OutlookIntegrationService } = await import("@/services/outlook-integration.service");
    await expect(OutlookIntegrationService.listMessages(tenant, "outlook", { folder: "inbox" })).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.find).toHaveBeenCalledWith("w1", "u1", "outlook");
    expect(mail.listMessages).not.toHaveBeenCalled();
  });
  it("refreshes once and retries a Graph 401 using the stored scopes", async () => {
    repo.find.mockResolvedValue(row());
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: "rotated-token", refresh_token: "rotated-refresh", expires_in: 3600, scope: row().scopes }), { status: 200 })); vi.stubGlobal("fetch", fetch);
    mail.listMessages.mockRejectedValueOnce(new CalendarIntegrationError("token_expired")).mockResolvedValueOnce({ messages: [], nextLink: null });
    const { OutlookIntegrationService } = await import("@/services/outlook-integration.service");
    await expect(OutlookIntegrationService.listMessages(tenant, "outlook", { folder: "inbox" })).resolves.toEqual({ messages: [], nextLink: null });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(fetch.mock.calls[0][1].body).get("scope")).toContain("Mail.Send");
    expect(mail.listMessages).toHaveBeenCalledTimes(2);
    expect(decryptSecret(repo.update.mock.calls[0][1].accessTokenEnc, KEY)).toBe("rotated-token");
    expect(decryptSecret(repo.update.mock.calls[0][1].refreshTokenEnc, KEY)).toBe("rotated-refresh");
  });
  it("marks revoked connections expired and preserves the CRM connection row on disconnect", async () => {
    repo.find.mockResolvedValue(row({ tokenExpiresAt: new Date(Date.now() - 5000) }));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })));
    const { OutlookIntegrationService } = await import("@/services/outlook-integration.service");
    await expect(OutlookIntegrationService.listMessages(tenant, "outlook", { folder: "inbox" })).rejects.toMatchObject({ code: "token_expired" });
    expect(repo.update).toHaveBeenCalledWith("connection-1", expect.objectContaining({ status: "expired" }));
    repo.update.mockClear();
    await OutlookIntegrationService.disconnect(tenant, "outlook");
    expect(repo.update).toHaveBeenCalledWith("connection-1", expect.objectContaining({ status: "disconnected", accessTokenEnc: "", refreshTokenEnc: null, tokenExpiresAt: null }));
  });
  it("records each sync timestamp only after its live provider read succeeds", async () => {
    repo.find.mockResolvedValue(row());
    mail.listMessages.mockResolvedValue({ messages: [{ id: "m1" }], nextLink: null });
    calendar.listEvents.mockResolvedValue([]);
    const { OutlookIntegrationService } = await import("@/services/outlook-integration.service");
    const result = await OutlookIntegrationService.sync(tenant, "outlook");
    expect(result.mailCount).toBe(1); expect(result.eventCount).toBe(0);
    expect(repo.update).toHaveBeenCalledTimes(2);
    expect(repo.update.mock.calls[0][1]).toHaveProperty("lastMailSyncAt");
    expect(repo.update.mock.calls[1][1]).toHaveProperty("lastCalendarSyncAt");
  });
  it("keeps the successful mail sync timestamp when the separate calendar fetch fails", async () => {
    repo.find.mockResolvedValue(row()); mail.listMessages.mockResolvedValue({ messages: [], nextLink: null });
    calendar.listEvents.mockRejectedValue(new CalendarIntegrationError("provider_api_failed"));
    const { OutlookIntegrationService } = await import("@/services/outlook-integration.service");
    await expect(OutlookIntegrationService.sync(tenant, "outlook")).rejects.toMatchObject({ code: "provider_api_failed" });
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update.mock.calls[0][1]).toHaveProperty("lastMailSyncAt");
  });
  it("syncs calendar events even when the calendar-only connection has not granted Mail.Read", async () => {
    repo.find.mockResolvedValue(row({ scopes: "openid User.Read Calendars.ReadWrite" }));
    calendar.listEvents.mockResolvedValue([{ id: "event-1" }]);
    const { OutlookIntegrationService } = await import("@/services/outlook-integration.service");
    await expect(OutlookIntegrationService.sync(tenant, "outlook")).resolves.toMatchObject({ mailCount: null, mailSkippedReason: "mail_read_not_granted", eventCount: 1 });
    expect(mail.listMessages).not.toHaveBeenCalled();
    expect(calendar.listEvents).toHaveBeenCalledTimes(1);
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update.mock.calls[0][1]).toHaveProperty("lastCalendarSyncAt");
  });
});
