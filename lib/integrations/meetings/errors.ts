import { ApiError } from "@/lib/http/errors";

export const ZOOM_ERROR_CODES = [
    "not_configured",
    "not_signed_in",
    "access_denied",
    "invalid_state",
    "missing_code",
    "token_exchange_failed",
    "permission_denied",
    "database_not_ready",
    "database_unavailable",
    "database_failed",
    "not_connected",
    "token_expired",
    "invalid_request",
    "provider_api_failed",
    "unknown",
] as const;

export type ZoomErrorCode = (typeof ZOOM_ERROR_CODES)[number];

const MESSAGES: Record<ZoomErrorCode, string> = {
    not_configured: "Zoom isn't configured yet. Add the required Zoom OAuth settings to the server and restart the app.",
    not_signed_in: "Your session has expired. Sign in again, then connect Zoom.",
    access_denied: "The Zoom connection was cancelled, so no account was connected.",
    invalid_state: "The Zoom authorization expired or was opened in another tab. Please try again.",
    missing_code: "Zoom didn't return an authorization code. Please try connecting again.",
    token_exchange_failed: "PrismConnex couldn't complete the Zoom connection. Check the Zoom app redirect URL and credentials.",
    permission_denied: "Zoom meeting permission wasn't granted. Enable meeting:write:meeting in the Zoom app and connect again.",
    database_not_ready: "Zoom connections can't be saved yet. Apply the IntegrationConnection database migration first.",
    database_unavailable: "The database is unavailable, so the Zoom connection couldn't be loaded or saved.",
    database_failed: "The Zoom connection couldn't be saved. Please try again.",
    not_connected: "Connect a Zoom account before creating a meeting.",
    token_expired: "Zoom access expired or was revoked. Reconnect your Zoom account.",
    invalid_request: "Check the meeting title, start time, duration, and time zone, then try again.",
    provider_api_failed: "Zoom couldn't create the meeting. Check your Zoom account permissions and try again.",
    unknown: "Something went wrong while connecting Zoom. Please try again.",
};

export class ZoomIntegrationError extends Error {
    constructor(public readonly code: ZoomErrorCode, detail?: string) {
        super(detail ? `${code}: ${detail}` : code);
        this.name = "ZoomIntegrationError";
    }
}

export function zoomErrorMessage(code: ZoomErrorCode) {
    return MESSAGES[code];
}

export function resolveZoomErrorCode(value: string | null | undefined): ZoomErrorCode {
    return (ZOOM_ERROR_CODES as readonly string[]).includes(value ?? "")
        ? (value as ZoomErrorCode)
        : "unknown";
}

export function zoomApiError(error: ZoomIntegrationError) {
    const status: Partial<Record<ZoomErrorCode, number>> = {
        not_signed_in: 401,
        access_denied: 409,
        not_connected: 409,
        token_expired: 409,
        invalid_state: 400,
        missing_code: 400,
        invalid_request: 400,
        not_configured: 503,
        database_not_ready: 503,
        database_unavailable: 503,
        provider_api_failed: 502,
    };
    return new ApiError(zoomErrorMessage(error.code), status[error.code] ?? 500, { reason: error.code });
}
