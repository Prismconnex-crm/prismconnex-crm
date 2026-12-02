import { ZOOM_SCOPE } from "./providers";
import { ZoomIntegrationError } from "./errors";
import type { CreateZoomMeetingInput } from "@/models/meeting-integration";

export type ZoomTokenResponse = {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
};

function basicAuth(clientId: string, clientSecret: string) {
    return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}

async function tokenRequest(body: Record<string, string>): Promise<ZoomTokenResponse> {
    const clientId = process.env.ZOOM_CLIENT_ID?.trim();
    const clientSecret = process.env.ZOOM_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) throw new ZoomIntegrationError("not_configured");

    let response: Response;
    try {
        response = await fetch("https://zoom.us/oauth/token", {
            method: "POST",
            headers: {
                Authorization: basicAuth(clientId, clientSecret),
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
            },
            body: new URLSearchParams(body),
            cache: "no-store",
        });
    } catch {
        throw new ZoomIntegrationError("provider_api_failed", "token endpoint unreachable");
    }

    const json = (await response.json().catch(() => ({}))) as Partial<ZoomTokenResponse> & {
        error?: string;
    };
    if (!response.ok || !json.access_token) {
        console.error("[zoom] token request failed", { status: response.status, error: json.error });
        if (body.grant_type === "refresh_token" && (response.status === 400 || response.status === 401)) {
            throw new ZoomIntegrationError("token_expired", json.error);
        }
        throw new ZoomIntegrationError("token_exchange_failed", json.error);
    }
    return json as ZoomTokenResponse;
}

export async function exchangeZoomCode(code: string, redirectUri: string) {
    const tokens = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
    if (tokens.scope && !tokens.scope.split(/[\s,]+/).includes(ZOOM_SCOPE)) {
        throw new ZoomIntegrationError("permission_denied", "meeting creation scope not granted");
    }
    return tokens;
}

export function refreshZoomToken(refreshToken: string) {
    return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
}

export async function createZoomMeeting(accessToken: string, input: CreateZoomMeetingInput) {
    let response: Response;
    try {
        response = await fetch("https://api.zoom.us/v2/users/me/meetings", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({
                topic: input.title,
                type: 2,
                start_time: new Date(input.startAt).toISOString(),
                duration: input.durationMinutes,
                timezone: input.timeZone,
            }),
            cache: "no-store",
        });
    } catch {
        throw new ZoomIntegrationError("provider_api_failed", "meeting endpoint unreachable");
    }

    const result = (await response.json().catch(() => ({}))) as {
        join_url?: unknown;
        code?: number;
        message?: string;
    };
    if (response.status === 401) throw new ZoomIntegrationError("token_expired", "401 from meeting API");
    if (response.status === 403) throw new ZoomIntegrationError("permission_denied", "403 from meeting API");
    if (!response.ok) {
        console.error("[zoom] meeting creation failed", { status: response.status, code: result.code });
        throw new ZoomIntegrationError("provider_api_failed", `status ${response.status}`);
    }

    if (typeof result.join_url !== "string") {
        throw new ZoomIntegrationError("provider_api_failed", "join URL missing");
    }

    let joinUrl: URL;
    try {
        joinUrl = new URL(result.join_url);
    } catch {
        throw new ZoomIntegrationError("provider_api_failed", "join URL invalid");
    }
    if (joinUrl.protocol !== "https:" || !(joinUrl.hostname === "zoom.us" || joinUrl.hostname.endsWith(".zoom.us"))) {
        throw new ZoomIntegrationError("provider_api_failed", "join URL host invalid");
    }

    // Zoom also returns a host-only start_url. Intentionally never read or
    // expose it; only the participant join_url leaves this module.
    return joinUrl.toString();
}
