import { NextRequest, NextResponse } from "next/server";
import { appOrigin } from "@/lib/integrations/calendar/route-helpers";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";
import { gmailErrorMessage } from "./errors";
import { ApiError } from "@/lib/http/errors";
import { ZodError } from "zod";

export function gmailJson(data: unknown, status = 200, headers: Record<string, string> = {}) {
    return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
}
export function assertGmailSameOrigin(req: NextRequest) {
    const origin = req.headers.get("origin");
    if (!origin || origin !== new URL(appOrigin(req)).origin || req.headers.get("sec-fetch-site") === "cross-site") {
        throw new ApiError("This action must be submitted from PrismConnex.", 403);
    }
}

export function gmailReturn(req: NextRequest, error?: unknown) {
    const url = new URL("/app/integrations", appOrigin(req));
    url.searchParams.set(error ? "gmail_error" : "gmail_connected", error ? error instanceof CalendarIntegrationError ? error.code : "unknown" : "1");
    return NextResponse.redirect(url);
}

export function gmailApiError(error: unknown) {
    if (error instanceof ZodError || error instanceof SyntaxError) return gmailJson({ error: { message: "Check the email address, subject and message.", code: "invalid_request" } }, 400);
    if (error instanceof ApiError) return gmailJson({ error: { message: error.message } }, error.statusCode);
    if (!(error instanceof CalendarIntegrationError)) return gmailJson({ error: { message: "Unable to complete the Gmail request. Please try again." } }, 500);
    const statuses: Record<string, number> = { not_signed_in: 401, permission_denied: 403, not_found: 404, invalid_request: 400, rate_limited: 429, provider_api_failed: 502, not_configured: 503, database_not_ready: 503, database_unavailable: 503, database_failed: 503 };
    return gmailJson({ error: { message: gmailErrorMessage(error.code), code: error.code } }, statuses[error.code] || 409, error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : {});
}
