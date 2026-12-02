import { decryptSecret } from "@/lib/integrations/token-crypto";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";

export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const GMAIL_SCOPE = `${GMAIL_READ_SCOPE} ${GMAIL_SEND_SCOPE}`;
export function hasGmailScopes(scope: string) {
    const granted = new Set(scope.split(/\s+/));
    return [GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE].every(value => granted.has(value));
}
export const GMAIL_STATE_COOKIE = "pcx_gmail_oauth";
export const GMAIL_STATE_SECONDS = 600;
export type GmailState = { state: string; verifier: string; userId: string; workspaceId: string; redirectUri: string; issuedAt: number };

export function gmailRedirectUri(origin: string) {
    try {
        const base = new URL(origin.trim());
        const expected = new URL("/api/integrations/gmail/callback", base);
        const actual = new URL(process.env.GOOGLE_GMAIL_REDIRECT_URI?.trim() || expected.href);
        if (actual.href !== expected.href || actual.username || actual.password ||
            (actual.protocol !== "https:" && !(actual.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(actual.hostname)))) throw new Error();
        return actual.href;
    } catch { throw new CalendarIntegrationError("not_configured"); }
}

export function buildGmailAuthorizeUrl(params: { clientId: string; redirectUri: string; state: string; codeChallenge: string }) {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({ client_id: params.clientId, redirect_uri: params.redirectUri,
        response_type: "code", scope: `openid email ${GMAIL_SCOPE}`, state: params.state,
        code_challenge: params.codeChallenge, code_challenge_method: "S256", access_type: "offline", prompt: "consent" }).toString();
    return url.toString();
}

export function openGmailState(sealed: string | undefined, key: string): GmailState {
    try {
        if (!sealed) throw new Error();
        const state = JSON.parse(decryptSecret(sealed, key)) as GmailState;
        if (!state || [state.state, state.verifier, state.userId, state.workspaceId, state.redirectUri].some(v => typeof v !== "string" || !v.trim()) ||
            !Number.isFinite(state.issuedAt) || state.issuedAt > Date.now() || Date.now() - state.issuedAt > GMAIL_STATE_SECONDS * 1000) throw new Error();
        return state;
    } catch {
        throw new CalendarIntegrationError("invalid_state");
    }
}

export async function verifyGmailAccess(token: string): Promise<string> {
    async function get(url: string) {
        let response: Response;
        try {
            response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
        } catch { throw new CalendarIntegrationError("provider_api_failed"); }
        if (!response.ok) throw new CalendarIntegrationError(response.status === 401 ? "token_expired" : response.status === 403 ? "permission_denied" : "provider_api_failed");
        return response;
    }
    // A label-list request verifies mailbox access without fetching messages.
    await get("https://gmail.googleapis.com/gmail/v1/users/me/labels");
    const identity = await (await get("https://openidconnect.googleapis.com/v1/userinfo")).json().catch(() => null);
    if (!identity?.email || identity.email_verified !== true) throw new CalendarIntegrationError("provider_api_failed");
    return identity.email;
}
