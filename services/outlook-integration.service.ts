import type { TenantContext } from "@/lib/auth/tenant";
import { decryptSecret, encryptSecret } from "@/lib/integrations/token-crypto";
import { IntegrationConnectionRepository } from "@/repositories/integration-connection.repository";
import { CalendarIntegrationError, calendarCredentials, refreshAccessToken } from "@/lib/integrations/calendar/oauth";
import * as MailApi from "@/lib/integrations/outlook/api";
import * as CalendarApi from "@/lib/integrations/calendar/api";
import type { CalendarProvider } from "@/lib/integrations/calendar/providers";
import { hasMicrosoftScope } from "@/lib/integrations/calendar/providers";
import type { OutlookReplyInput, OutlookSendInput } from "@/models/outlook-integration";

const CATEGORY = "calendar";
type Row = NonNullable<Awaited<ReturnType<typeof IntegrationConnectionRepository.find>>>;
function assertProvider(provider: string): asserts provider is CalendarProvider { if (provider !== "outlook" && provider !== "microsoft365") throw new CalendarIntegrationError("unsupported_provider"); }
function expiresIn(seconds?: number) { return seconds ? new Date(Date.now() + seconds * 1000) : null; }
export class OutlookIntegrationService {
  static async status(tenant: TenantContext) {
    const [rows] = await Promise.all([IntegrationConnectionRepository.listForUser(tenant.workspaceId, tenant.userId, CATEGORY)]);
    return { configured: Boolean(process.env.MICROSOFT_CLIENT_ID?.trim() && process.env.MICROSOFT_CLIENT_SECRET?.trim() && (process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim().length ?? 0) >= 32), connections: rows.filter(r => r.provider === "outlook" || r.provider === "microsoft365").map(r => ({ provider: r.provider, accountId: r.accountId, accountEmail: r.accountEmail, status: r.status, scopes: r.scopes, lastMailSyncAt: r.lastMailSyncAt?.toISOString() ?? null, lastCalendarSyncAt: r.lastCalendarSyncAt?.toISOString() ?? null, lastError: r.lastError })) };
  }
  private static async withToken<T>(tenant: TenantContext, provider: CalendarProvider, action: (token: string) => Promise<T>, requiredScope?: string) {
    assertProvider(provider);
    const row = await IntegrationConnectionRepository.find(tenant.workspaceId, tenant.userId, provider);
    if (!row || row.status !== "connected") throw new CalendarIntegrationError("not_connected");
    if (requiredScope && !hasMicrosoftScope(row.scopes, requiredScope)) throw new CalendarIntegrationError("permission_denied", `missing ${requiredScope} consent`);
    const key = calendarCredentials(provider).encryptionKey;
    let token: string;
    try { token = row.tokenExpiresAt && row.tokenExpiresAt.getTime() > Date.now() + 60_000 ? decryptSecret(row.accessTokenEnc, key) : ""; } catch { token = ""; }
    let updates: Record<string, unknown> = {};
    const refresh = async () => {
      if (!row.refreshTokenEnc) throw new CalendarIntegrationError("token_expired");
      const refreshed = await refreshAccessToken(provider, decryptSecret(row.refreshTokenEnc, key), row.scopes);
      token = refreshed.access_token; updates = { accessTokenEnc: encryptSecret(token, key), tokenExpiresAt: expiresIn(refreshed.expires_in), ...(refreshed.refresh_token ? { refreshTokenEnc: encryptSecret(refreshed.refresh_token, key) } : {}), ...(refreshed.scope ? { scopes: refreshed.scope } : {}) };
    };
    try {
      if (!token) await refresh();
      let result: T;
      try { result = await action(token); }
      catch (error) { if (!(error instanceof CalendarIntegrationError) || error.code !== "token_expired" || Object.keys(updates).length) throw error; await refresh(); result = await action(token); }
      if (Object.keys(updates).length) await IntegrationConnectionRepository.update(row.id, updates as never);
      return { result, row };
    } catch (error) {
      if (error instanceof CalendarIntegrationError && error.code === "token_expired") await IntegrationConnectionRepository.update(row.id, { status: "expired", lastError: "Microsoft access expired or was revoked", lastCheckedAt: new Date() }).catch(() => undefined);
      throw error;
    }
  }
  static listMessages(tenant: TenantContext, provider: CalendarProvider, params: { folder: "inbox" | "sent"; search?: string; nextLink?: string }) { return this.withToken(tenant, provider, t => MailApi.listMessages(t, params), "Mail.Read").then(x => x.result); }
  static hasIncomingSince(tenant: TenantContext, provider: CalendarProvider, email: string, since: Date) { return this.withToken(tenant, provider, t => MailApi.hasIncomingSince(t, email, since), "Mail.Read").then(x => x.result); }
  static incomingSince(tenant: TenantContext, provider: CalendarProvider, email: string, since: Date) { return this.withToken(tenant, provider, t => MailApi.incomingSince(t, email, since), "Mail.Read").then(x => x.result); }
  static bouncedSince(tenant: TenantContext, provider: CalendarProvider, email: string, since: Date) { return this.withToken(tenant, provider, t => MailApi.bouncedSince(t, email, since), "Mail.Read").then(x => x.result); }
  static sendRichMessage(tenant: TenantContext, provider: CalendarProvider, input: MailApi.OutlookRichSendInput) { return this.withToken(tenant, provider, t => MailApi.sendRichMessage(t, input), "Mail.Send").then(x => x.result); }
  static getMessage(tenant: TenantContext, provider: CalendarProvider, id: string) { return this.withToken(tenant, provider, t => MailApi.getMessage(t, id), "Mail.Read").then(x => x.result); }
  static getMessageSummary(tenant: TenantContext, provider: CalendarProvider, id: string) { return this.withToken(tenant, provider, t => MailApi.getMessageSummary(t, id), "Mail.Read").then(x => x.result); }
  static sendMessage(tenant: TenantContext, provider: CalendarProvider, input: OutlookSendInput) { return this.withToken(tenant, provider, t => MailApi.sendMessage(t, input), "Mail.Send").then(x => x.result); }
  static replyToMessage(tenant: TenantContext, provider: CalendarProvider, id: string, input: OutlookReplyInput) { return this.withToken(tenant, provider, t => MailApi.replyToMessage(t, id, input), "Mail.Send").then(x => x.result); }
  static async sync(tenant: TenantContext, provider: CalendarProvider) {
    const connection = await IntegrationConnectionRepository.find(tenant.workspaceId, tenant.userId, provider);
    if (!connection || connection.status !== "connected") throw new CalendarIntegrationError("not_connected");
    let mailCount: number | null = null;
    let mailAt: Date | null = null;
    const canReadMail = hasMicrosoftScope(connection.scopes, "Mail.Read");
    if (canReadMail) {
      const mail = await this.withToken(tenant, provider, async token => MailApi.listMessages(token, { folder: "inbox" }));
      mailCount = mail.result.messages.length;
      mailAt = new Date();
      await IntegrationConnectionRepository.update(mail.row.id, { lastMailSyncAt: mailAt });
    }
    const calendar = await this.withToken(tenant, provider, async token => {
      const from = new Date(); const to = new Date(from.getTime() + 30 * 86400000);
      return CalendarApi.listEvents(provider, token, { calendarId: "primary", from: from.toISOString(), to: to.toISOString(), limit: 100 });
    });
    const calendarAt = new Date();
    await IntegrationConnectionRepository.update(calendar.row.id, { lastCalendarSyncAt: calendarAt });
    return { mailCount, mailSkippedReason: canReadMail ? null : "mail_read_not_granted", eventCount: calendar.result.length, lastMailSyncAt: mailAt?.toISOString() ?? null, lastCalendarSyncAt: calendarAt.toISOString() };
  }
  static async disconnect(tenant: TenantContext, provider: CalendarProvider) {
    assertProvider(provider);
    const row: Row | null = await IntegrationConnectionRepository.find(tenant.workspaceId, tenant.userId, provider);
    if (!row) return;
    await IntegrationConnectionRepository.update(row.id, { status: "disconnected", accessTokenEnc: "", refreshTokenEnc: null, tokenExpiresAt: null, lastError: null, lastCheckedAt: new Date() });
  }
}
