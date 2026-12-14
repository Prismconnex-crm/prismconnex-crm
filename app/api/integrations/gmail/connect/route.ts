import { NextRequest, NextResponse } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { calendarCredentials, CalendarIntegrationError, createPkcePair } from "@/lib/integrations/calendar/oauth";
import { appOrigin } from "@/lib/integrations/calendar/route-helpers";
import { encryptSecret } from "@/lib/integrations/token-crypto";
import { buildGmailAuthorizeUrl, gmailRedirectUri, GMAIL_STATE_COOKIE, GMAIL_STATE_SECONDS } from "@/lib/integrations/gmail/oauth";
import { gmailReturn } from "@/lib/integrations/gmail/route-helpers";
import { GmailIntegrationService } from "@/services/gmail-integration.service";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
    try {
        // Set the state cookie on the same host as the callback (localhost vs 127.0.0.1).
        const canonical = new URL(appOrigin(req));
        // NextRequest normalizes loopback IPs even in req.url; Host preserves the browser host.
        const host = req.headers.get("host") || new URL(req.url).host;
        if (host !== canonical.host) return NextResponse.redirect(new URL("/api/integrations/gmail/connect", canonical));
        const tenant = await resolveTenant();
        if (!tenant) throw new CalendarIntegrationError("not_signed_in");
        const { clientId, encryptionKey } = calendarCredentials("google");
        await GmailIntegrationService.assertReady();
        const redirectUri = gmailRedirectUri(appOrigin(req));
        const { state, verifier, challenge } = createPkcePair();
        const response = NextResponse.redirect(buildGmailAuthorizeUrl({ clientId, redirectUri, state, codeChallenge: challenge }));
        response.cookies.set(GMAIL_STATE_COOKIE, encryptSecret(JSON.stringify({ state, verifier, userId: tenant.userId, workspaceId: tenant.workspaceId, redirectUri, issuedAt: Date.now() }), encryptionKey), {
            httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/integrations/gmail", maxAge: GMAIL_STATE_SECONDS,
        });
        return response;
    } catch (error) { return gmailReturn(req, error); }
}
