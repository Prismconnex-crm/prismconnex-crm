import type { TenantContext } from "@/lib/auth/tenant";
import { IntegrationConnectionRepository as Repository } from "@/repositories/integration-connection.repository";
import { CalendarIntegrationError, calendarCredentials, exchangeCode, refreshAccessToken } from "@/lib/integrations/calendar/oauth";
import { missingCalendarEnv } from "@/lib/integrations/calendar/providers";
import { encryptSecret, decryptSecret } from "@/lib/integrations/token-crypto";
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE, hasGmailScopes, verifyGmailAccess } from "@/lib/integrations/gmail/oauth";
import { gmailErrorMessage } from "@/lib/integrations/gmail/errors";
import * as MailApi from "@/lib/integrations/gmail/api";
import type { GmailListInput, GmailReplyInput, GmailSendInput } from "@/models/gmail-integration";
import type { GmailStatus } from "@/models/gmail-integration";

async function db<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
        const code = (error as { code?: string })?.code;
        throw new CalendarIntegrationError(code === "P2021" ? "database_not_ready" : code === "P1001" || code === "P2024" ? "database_unavailable" : "database_failed");
    }
}

export class GmailIntegrationService {
    static assertReady() { return db(() => Repository.assertReady()); }

    static async status(tenant: TenantContext): Promise<GmailStatus> {
        const missingEnv = missingCalendarEnv("google");
        try {
            const row = await db(() => Repository.find(tenant.workspaceId, tenant.userId, "gmail"));
            return { configured: missingEnv.length === 0, missingEnv, storageError: null, mailboxReady: Boolean(row && hasGmailScopes(row.scopes || "")), connection: row ? {
                accountEmail: row.accountEmail, status: row.status, lastError: row.lastError,
                connectedAt: row.connectedAt.toISOString(), lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
            } : null };
        } catch (error) {
            return { configured: missingEnv.length === 0, missingEnv, connection: null, storageError: gmailErrorMessage(error instanceof CalendarIntegrationError ? error.code : "unknown") };
        }
    }

    static async complete(tenant: TenantContext, params: { code: string; verifier: string; redirectUri: string }) {
        const { encryptionKey } = calendarCredentials("google");
        const tokens = await exchangeCode({ ...params, provider: "google" });
        // Never assume consent: Google allows individual permissions to be unchecked.
        if (!hasGmailScopes(tokens.scope || "")) throw new CalendarIntegrationError("permission_denied");
        const accountEmail = await verifyGmailAccess(tokens.access_token);
        const existing = await db(() => Repository.find(tenant.workspaceId, tenant.userId, "gmail"));
        const retainedRefreshToken = existing?.accountEmail === accountEmail ? existing.refreshTokenEnc : null;
        await db(() => Repository.upsert({ workspaceId: tenant.workspaceId, userId: tenant.userId, provider: "gmail", category: "email",
            accountEmail, scopes: tokens.scope!, accessTokenEnc: encryptSecret(tokens.access_token, encryptionKey),
            refreshTokenEnc: tokens.refresh_token ? encryptSecret(tokens.refresh_token, encryptionKey) : retainedRefreshToken,
            tokenExpiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : null }));
    }

    private static async withToken<T>(tenant: TenantContext, action: (token: string, accountEmail: string | null) => Promise<T>, requiredScopes: string[] = []) {
        const row = await db(() => Repository.find(tenant.workspaceId, tenant.userId, "gmail"));
        if (!row) throw new CalendarIntegrationError("not_connected");
        if (row.status === "expired" || row.status === "disconnected") throw new CalendarIntegrationError("token_expired");
        if (requiredScopes.some(scope => !row.scopes.split(/\s+/).includes(scope))) throw new CalendarIntegrationError("permission_denied");
        const { encryptionKey } = calendarCredentials("google");
        let refreshed = false;
        const refresh = async () => {
            if (!row.refreshTokenEnc) throw new CalendarIntegrationError("token_expired");
            let refreshToken: string;
            try { refreshToken = decryptSecret(row.refreshTokenEnc, encryptionKey); }
            catch { throw new CalendarIntegrationError("token_expired"); }
            const tokens = await refreshAccessToken("google", refreshToken);
            refreshed = true;
            if (tokens.scope && requiredScopes.some(scope => !tokens.scope!.split(/\s+/).includes(scope))) throw new CalendarIntegrationError("permission_denied");
            // Persist rotated tokens before the API call, even if that call later fails.
            await db(() => Repository.update(row.id, {
                accessTokenEnc: encryptSecret(tokens.access_token, encryptionKey),
                ...(tokens.refresh_token ? { refreshTokenEnc: encryptSecret(tokens.refresh_token, encryptionKey) } : {}),
                ...(tokens.scope ? { scopes: tokens.scope } : {}),
                tokenExpiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : null,
            }));
            return tokens.access_token;
        };
        try {
            let token = "";
            if (row.tokenExpiresAt && row.tokenExpiresAt.getTime() > Date.now() + 60_000) {
                try { token = decryptSecret(row.accessTokenEnc, encryptionKey); } catch { /* Refresh below. */ }
            }
            if (!token) token = await refresh();
            let result: T;
            try { result = await action(token, row.accountEmail); }
            catch (error) {
                if (refreshed || !(error instanceof CalendarIntegrationError) || error.code !== "token_expired") throw error;
                result = await action(await refresh(), row.accountEmail);
            }
            // Once Google confirms a send, bookkeeping failure must not invite a duplicate retry.
            await db(() => Repository.update(row.id, { status: "connected", lastError: null, lastCheckedAt: new Date() })).catch(() => undefined);
            return result;
        } catch (error) {
            const code = error instanceof CalendarIntegrationError ? error.code : "provider_api_failed";
            await db(() => Repository.update(row.id, { status: code === "token_expired" ? "expired" : "error", lastError: code, lastCheckedAt: new Date() })).catch(() => undefined);
            throw error;
        }
    }

    static async check(tenant: TenantContext) {
        const row = await db(() => Repository.find(tenant.workspaceId, tenant.userId, "gmail"));
        if (!row) throw new CalendarIntegrationError("not_connected");
        await this.withToken(tenant, async token => {
            const email = await verifyGmailAccess(token);
            if (email !== row.accountEmail) throw new CalendarIntegrationError("account_mismatch");
        });
        return this.status(tenant);
    }
    static listMessages(tenant: TenantContext, params: GmailListInput) {
        return this.withToken(tenant, token => MailApi.listMessages(token, params), [GMAIL_READ_SCOPE]);
    }
    static hasIncomingSince(tenant: TenantContext, email: string, since: Date) {
        return this.withToken(tenant, token => MailApi.hasIncomingSince(token, email, since), [GMAIL_READ_SCOPE]);
    }
    static incomingSince(tenant: TenantContext, email: string, since: Date) {
        return this.withToken(tenant, token => MailApi.incomingSince(token, email, since), [GMAIL_READ_SCOPE]);
    }
    static bouncedSince(tenant: TenantContext, email: string, since: Date) {
        return this.withToken(tenant, token => MailApi.bouncedSince(token, email, since), [GMAIL_READ_SCOPE]);
    }
    static sendRichMessage(tenant: TenantContext, input: MailApi.GmailRichSendInput) {
        return this.withToken(tenant, (token, email) => MailApi.sendRichMessage(token, input, email || ""), [GMAIL_SEND_SCOPE]);
    }
    static getMessage(tenant: TenantContext, id: string) {
        return this.withToken(tenant, token => MailApi.getMessage(token, id), [GMAIL_READ_SCOPE]);
    }
    static getMessageSummary(tenant: TenantContext, id: string) {
        return this.withToken(tenant, token => MailApi.getMessageSummary(token, id), [GMAIL_READ_SCOPE]);
    }
    static sendMessage(tenant: TenantContext, input: GmailSendInput) {
        return this.withToken(tenant, (token, email) => MailApi.sendMessage(token, input, email || ""), [GMAIL_SEND_SCOPE]);
    }
    static replyMessage(tenant: TenantContext, id: string, input: GmailReplyInput) {
        return this.withToken(tenant, (token, email) => MailApi.replyMessage(token, id, input, email || ""), [GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE]);
    }

    static async disconnect(tenant: TenantContext) {
        const row = await db(() => Repository.find(tenant.workspaceId, tenant.userId, "gmail"));
        // Google revocation may revoke all grants for this OAuth client, including Calendar.
        // Remove only this local connection; global revocation is available in Google Account.
        if (row) await db(() => Repository.delete(row.id));
    }
}
