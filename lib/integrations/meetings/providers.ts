import { randomBytes } from "node:crypto";
import { MIN_ENCRYPTION_KEY_LENGTH } from "@/lib/integrations/calendar/providers";
import { ZoomIntegrationError } from "./errors";

export const ZOOM_PROVIDER = "zoom" as const;
export const ZOOM_SCOPE = "meeting:write:meeting";
export const ZOOM_STATE_COOKIE_PREFIX = "pcx_zoom_oauth_";
export const ZOOM_STATE_MAX_AGE_SECONDS = 10 * 60;

export function zoomStateCookieName(state: string) {
    // State is generated from 24 random bytes encoded as base64url (32 chars).
    // A per-attempt cookie keeps simultaneous OAuth attempts in separate tabs
    // from overwriting each other's CSRF state.
    if (!/^[A-Za-z0-9_-]{32}$/.test(state)) {
        throw new ZoomIntegrationError("invalid_state", "malformed state");
    }
    return `${ZOOM_STATE_COOKIE_PREFIX}${state}`;
}

type Env = Record<string, string | undefined>;

function present(value: string | undefined) {
    return Boolean(value?.trim());
}

export function missingZoomEnv(env: Env = process.env) {
    const missing: string[] = [];
    if (!present(env.ZOOM_CLIENT_ID)) missing.push("ZOOM_CLIENT_ID");
    if (!present(env.ZOOM_CLIENT_SECRET)) missing.push("ZOOM_CLIENT_SECRET");
    if ((env.INTEGRATIONS_ENCRYPTION_KEY?.trim().length ?? 0) < MIN_ENCRYPTION_KEY_LENGTH) {
        missing.push("INTEGRATIONS_ENCRYPTION_KEY");
    }
    return missing;
}

export function zoomCredentials() {
    const missing = missingZoomEnv();
    if (missing.length) throw new ZoomIntegrationError("not_configured", missing.join(", "));
    return {
        clientId: process.env.ZOOM_CLIENT_ID!.trim(),
        clientSecret: process.env.ZOOM_CLIENT_SECRET!.trim(),
        encryptionKey: process.env.INTEGRATIONS_ENCRYPTION_KEY!.trim(),
    };
}

export function zoomRedirectUri(origin: string, env: Env = process.env) {
    const override = env.ZOOM_VIDEO_REDIRECT_URI?.trim();
    return override || `${origin.replace(/\/$/, "")}/api/integrations/meetings/zoom/callback`;
}

export function newZoomState() {
    return randomBytes(24).toString("base64url");
}

export function buildZoomAuthorizeUrl(params: { clientId: string; redirectUri: string; state: string }) {
    const url = new URL("https://zoom.us/oauth/authorize");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", params.clientId);
    url.searchParams.set("redirect_uri", params.redirectUri);
    url.searchParams.set("state", params.state);
    // Zoom scopes are configured on the Marketplace OAuth app. Keep the app
    // permission limited there to meeting:write:meeting.
    return url.toString();
}
