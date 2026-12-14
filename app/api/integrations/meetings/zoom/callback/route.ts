import { NextRequest, NextResponse } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { appOrigin } from "@/lib/integrations/calendar/route-helpers";
import { ZoomIntegrationError, resolveZoomErrorCode } from "@/lib/integrations/meetings/errors";
import { openZoomState } from "@/lib/integrations/meetings/oauth";
import { zoomCredentials, zoomRedirectUri, zoomStateCookieName } from "@/lib/integrations/meetings/providers";
import { ZoomMeetingService } from "@/services/zoom-meeting.service";

export const dynamic = "force-dynamic";

function redirectToIntegrations(req: NextRequest, result: { connected: true } | { error: ReturnType<typeof resolveZoomErrorCode> }) {
    const url = new URL("/app/integrations", appOrigin(req));
    if ("connected" in result) {
        url.searchParams.set("meeting_connected", "zoom");
    } else {
        url.searchParams.set("meeting_error", result.error);
        url.searchParams.set("provider", "zoom");
    }
    return NextResponse.redirect(url);
}

function finish(response: NextResponse, state?: string) {
    if (!state || !/^[A-Za-z0-9_-]{32}$/.test(state)) return response;
    response.cookies.set(zoomStateCookieName(state), "", {
        path: "/api/integrations/meetings/zoom",
        maxAge: 0,
    });
    return response;
}

export async function GET(req: NextRequest) {
    const search = req.nextUrl.searchParams;
    const returnedState = search.get("state");
    const key = process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim() ?? "";
    let response: NextResponse;

    try {
        if (!key) throw new ZoomIntegrationError("not_configured", "INTEGRATIONS_ENCRYPTION_KEY");
        if (!returnedState) throw new ZoomIntegrationError("invalid_state", "state missing from callback");
        const statePayload = openZoomState(req.cookies.get(zoomStateCookieName(returnedState))?.value, key);
        const providerError = search.get("error");
        if (providerError) {
            if (providerError === "access_denied") throw new ZoomIntegrationError("access_denied");
            throw new ZoomIntegrationError("token_exchange_failed", providerError);
        }
        if (returnedState !== statePayload.state) {
            throw new ZoomIntegrationError("invalid_state", "state mismatch");
        }
        if (zoomRedirectUri(appOrigin(req)) !== statePayload.redirectUri) {
            throw new ZoomIntegrationError("invalid_state", "redirect URI changed during OAuth");
        }

        const code = search.get("code");
        if (!code) throw new ZoomIntegrationError("missing_code");

        const tenant = await resolveTenant();
        if (!tenant) throw new ZoomIntegrationError("not_signed_in");
        if (tenant.userId !== statePayload.userId || tenant.workspaceId !== statePayload.workspaceId) {
            throw new ZoomIntegrationError("invalid_state", "session changed during OAuth");
        }

        zoomCredentials();
        await ZoomMeetingService.completeConnection(tenant, { code, redirectUri: statePayload.redirectUri });
        response = redirectToIntegrations(req, { connected: true });
    } catch (error) {
        if (error instanceof ZoomIntegrationError) {
            console.warn("[zoom] callback failed", { reason: error.code });
            response = redirectToIntegrations(req, { error: error.code });
        } else {
            console.error("[zoom] callback failed", error);
            response = redirectToIntegrations(req, { error: "unknown" });
        }
    }
    return finish(response, returnedState ?? undefined);
}
