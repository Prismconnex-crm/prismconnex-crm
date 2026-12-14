import { NextRequest, NextResponse } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { appOrigin } from "@/lib/integrations/calendar/route-helpers";
import { ZoomIntegrationError, resolveZoomErrorCode } from "@/lib/integrations/meetings/errors";
import {
    buildZoomAuthorizeUrl,
    newZoomState,
    zoomCredentials,
    zoomRedirectUri,
    ZOOM_STATE_MAX_AGE_SECONDS,
    zoomStateCookieName,
} from "@/lib/integrations/meetings/providers";
import { sealZoomState } from "@/lib/integrations/meetings/oauth";
import { ZoomMeetingService } from "@/services/zoom-meeting.service";

export const dynamic = "force-dynamic";

function backToIntegrations(req: NextRequest, code: ReturnType<typeof resolveZoomErrorCode>) {
    const url = new URL("/app/integrations", appOrigin(req));
    url.searchParams.set("meeting_error", code);
    url.searchParams.set("provider", "zoom");
    return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
    try {
        const tenant = await resolveTenant();
        if (!tenant) return backToIntegrations(req, "not_signed_in");

        const { clientId, encryptionKey } = zoomCredentials();
        await ZoomMeetingService.assertStorageReady();

        const state = newZoomState();
        const redirectUri = zoomRedirectUri(appOrigin(req));
        const response = NextResponse.redirect(buildZoomAuthorizeUrl({ clientId, redirectUri, state }));
        response.cookies.set(
            zoomStateCookieName(state),
            sealZoomState({
                state,
                userId: tenant.userId,
                workspaceId: tenant.workspaceId,
                redirectUri,
                issuedAt: Date.now(),
            }, encryptionKey),
            {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "lax",
                path: "/api/integrations/meetings/zoom",
                maxAge: ZOOM_STATE_MAX_AGE_SECONDS,
            }
        );
        return response;
    } catch (error) {
        if (error instanceof ZoomIntegrationError) {
            console.warn("[zoom] connect refused", { reason: error.code });
            return backToIntegrations(req, error.code);
        }
        console.error("[zoom] connect failed", error);
        return backToIntegrations(req, "unknown");
    }
}
