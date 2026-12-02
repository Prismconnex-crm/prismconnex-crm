import { calendarErrorMessage, resolveCalendarErrorCode } from "@/lib/integrations/calendar/errors";

export function gmailErrorMessage(raw: string | null | undefined) {
    const code = resolveCalendarErrorCode(raw);
    if (code === "permission_denied") return "Gmail access was not granted. Enable the Gmail API in Google Cloud, then reconnect and allow reading and sending email.";
    if (code === "not_configured") return "Check GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, INTEGRATIONS_ENCRYPTION_KEY and the Gmail callback URL in the server configuration.";
    if (code === "not_connected") return "Connect Gmail from Integrations → Email Configuration first.";
    if (code === "invalid_request") return "Check the email address, subject and message. A reply also requires a valid original Message-ID.";
    if (code === "rate_limited") return "Gmail is temporarily limiting requests. Wait a moment before retrying.";
    if (code === "account_mismatch") return "The connected Google account has changed. Reconnect Gmail.";
    if (code === "not_found") return "This email is no longer available in Gmail. Refresh the mailbox.";
    return calendarErrorMessage(code).replace(/calendar/g, "Gmail account").replace(/Calendar/g, "Gmail");
}
