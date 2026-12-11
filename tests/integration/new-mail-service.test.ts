import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ recipient: vi.fn(), create: vi.fn(), summary: vi.fn(), find: vi.fn(), gmail: vi.fn(), outlook: vi.fn(), tenant: vi.fn() }));
vi.mock("@/repositories/notification.repository", () => ({ NotificationRepository: { recipient: mocks.recipient, createIfAbsent: mocks.create } }));
vi.mock("@/repositories/integration-connection.repository", () => ({ IntegrationConnectionRepository: { find: mocks.find } }));
vi.mock("@/services/gmail-integration.service", () => ({ GmailIntegrationService: { listMessages: mocks.gmail, getMessageSummary: mocks.summary } }));
vi.mock("@/services/outlook-integration.service", () => ({ OutlookIntegrationService: { listMessages: mocks.outlook, getMessageSummary: mocks.summary } }));
vi.mock("@/lib/auth/tenant", () => ({ resolveTenant: mocks.tenant }));
import { NewMailService } from "@/services/new-mail.service";
import { GET, POST } from "@/app/api/notifications/mail/route";

const tenant = { workspaceId: "workspace-a", userId: "user-a", email: "me@example.com", role: "VIEWER" };
const connection = { id: "connection", status: "connected", connectedAt: new Date("2026-12-01"), scopes: "https://www.googleapis.com/auth/gmail.readonly Mail.Read", accessTokenEnc: "DO_NOT_RETURN" };
beforeEach(() => {
    vi.resetAllMocks();
    mocks.summary.mockRejectedValue({code:'not_found'});
    mocks.tenant.mockResolvedValue(tenant);
    mocks.recipient.mockResolvedValue({ preferences: { notifyMessage: true } });
    mocks.find.mockResolvedValue(connection);
    mocks.gmail.mockResolvedValue({ messages: [{ id: "g1", from: '"Alice" <alice@example.com>', subject: "Hi", date: "2026-12-04T10:00:00Z", snippet: "PRIVATE BODY" }] });
    mocks.outlook.mockResolvedValue({ messages: [{ id: "o1", senderName: "Bob", senderAddress: "bob@example.com", subject: "Hello", receivedAt: "2026-12-04T10:00:00Z", preview: "PRIVATE BODY" }] });
});
describe("mail notification snapshots", () => {
    it('saves a detected email even after newer mail pushes it off the inbox page',async()=>{
        mocks.summary.mockResolvedValue({id:'older-detected',from:'Alice <alice@example.com>',subject:'Still save me',date:'2026-12-04T10:00:00Z'});
        mocks.create.mockResolvedValue({id:'n'});
        expect(await NewMailService.record(tenant,'gmail',['older-detected'])).toEqual({created:1});
        expect(mocks.summary).toHaveBeenCalledWith(tenant,'older-detected');
        expect(mocks.create.mock.calls[0][2].description).toBe('Still save me');
    });
    it('does not acknowledge a failed message lookup as a successful save',async()=>{
        mocks.summary.mockRejectedValue({code:'provider_api_failed'});
        await expect(NewMailService.record(tenant,'gmail',['older-detected'])).rejects.toThrow(/retried/);
        expect(mocks.create).not.toHaveBeenCalled();
    });
    it('saves only server-verified inbox metadata and never creates another email alert', async()=>{
        mocks.create.mockResolvedValue({id:'notification'});
        expect(await NewMailService.record(tenant,'gmail',['g1','not-in-inbox'])).toEqual({created:1});
        expect(mocks.create).toHaveBeenCalledWith(tenant.workspaceId,null,expect.objectContaining({recipientId:tenant.userId,type:'message.new',title:'You received mail from Alice',description:'Hi',href:'/app/gmail'}),{inAppOnly:true});
        expect(mocks.outlook).not.toHaveBeenCalled();
        expect(JSON.stringify(mocks.create.mock.calls)).not.toContain('PRIVATE BODY');
        const firstKey=mocks.create.mock.calls[0][2].eventKey;
        mocks.find.mockResolvedValue({...connection,connectedAt:new Date('2026-12-07')});
        await NewMailService.record(tenant,'gmail',['g1']);
        expect(mocks.create.mock.calls[1][2].eventKey).toBe(firstKey);
    });
    it('respects Messages preferences when storing incoming mail',async()=>{
        mocks.recipient.mockResolvedValue({preferences:{notifyMessage:false}});
        expect(await NewMailService.record(tenant,'gmail',['g1'])).toEqual({created:0});
        expect(mocks.create).not.toHaveBeenCalled();
    });
    it('requires authentication and validates mail notification requests',async()=>{
        mocks.tenant.mockResolvedValueOnce(null);
        expect((await POST(new Request('http://localhost/api/notifications/mail',{method:'POST',body:'{}'}))).status).toBe(401);
        expect((await POST(new Request('http://localhost/api/notifications/mail',{method:'POST',body:JSON.stringify({provider:'other',ids:['g1']})}))).status).toBe(400);
        expect(mocks.create).not.toHaveBeenCalled();
    });
    it("checks only the signed-in user's connections and returns metadata without tokens or bodies", async () => {
        const result = await NewMailService.snapshot(tenant);
        expect(result.mailboxes.map((mailbox) => mailbox.provider)).toEqual(["gmail", "outlook", "microsoft365"]);
        expect(mocks.find.mock.calls.every(([workspace, user]) => workspace === tenant.workspaceId && user === tenant.userId)).toBe(true);
        expect(result.mailboxes[0].messages[0].sender).toBe("Alice");
        expect(JSON.stringify(result)).not.toContain("DO_NOT_RETURN");
        expect(JSON.stringify(result)).not.toContain("PRIVATE BODY");
    });
    it("respects disabled Messages preferences without calling mail providers", async () => {
        mocks.recipient.mockResolvedValue({ preferences: { notifyMessage: false } });
        expect(await NewMailService.snapshot(tenant)).toEqual({ enabled: false, mailboxes: [] });
        expect(mocks.find).not.toHaveBeenCalled();
    });
    it("skips disconnected accounts and accounts without mailbox permissions", async () => {
        mocks.find.mockImplementation(async (_workspace, _user, provider) => provider === "gmail" ? { ...connection, status: "disconnected" } : { ...connection, scopes: "Calendars.ReadWrite" });
        expect((await NewMailService.snapshot(tenant)).mailboxes).toEqual([]);
        expect(mocks.gmail).not.toHaveBeenCalled();
        expect(mocks.outlook).not.toHaveBeenCalled();
    });
    it("keeps other inboxes working if one provider fails", async () => {
        mocks.gmail.mockRejectedValue(new Error("Expired connection"));
        expect((await NewMailService.snapshot(tenant)).mailboxes).toHaveLength(2);
    });
    it("retries transient Gmail failures but leaves expired and disconnected grants alone", async () => {
        mocks.find.mockImplementation(async (_workspace, _user, provider) => provider === "gmail"
            ? { ...connection, status: "error", lastError: "provider_api_failed" }
            : { ...connection, status: "expired" });
        expect((await NewMailService.snapshot(tenant)).mailboxes.map((item) => item.provider)).toEqual(["gmail"]);
        expect(mocks.gmail).toHaveBeenCalledOnce();
        expect(mocks.outlook).not.toHaveBeenCalled();
    });
    it("requires authentication and prevents caching private metadata", async () => {
        mocks.tenant.mockResolvedValueOnce(null);
        expect((await GET()).status).toBe(401);
        const response = await GET();
        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    });
});
