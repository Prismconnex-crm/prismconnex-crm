# Gmail and Google Calendar setup

## Diagnosed redirect mismatch

The local app uses `APP_URL=http://localhost:3000` and generates exactly:

```text
http://localhost:3000/api/integrations/gmail/callback
```

The Connect Gmail button reproduced Google's `400 redirect_uri_mismatch` for this URL on 2026-11-19. Google rejects the request before invoking the callback because the URI is not registered for the client used in the request. A Supabase sign-in callback and a Calendar callback are separate and do not authorize this URI. The application already has this callback route. Google Cloud's private registered-URI list was not inspected or changed.

## Manual Google Cloud configuration

1. Open [Google Cloud Console](https://console.cloud.google.com/), select the project containing the OAuth client whose ID matches `GOOGLE_CLIENT_ID` in your local configuration. Do not create a replacement client unless you intentionally want to change the client shared by Calendar.
2. Go to **APIs & Services → Library → Gmail API → Enable**. Keep Google Calendar API enabled for Calendar.
3. Go to **Google Auth Platform → Branding**. If prompted, choose Get started. Set the application name, support email and developer contact information. For public deployment, provide the required homepage, privacy policy, terms and verified domains.
4. In **Audience**, choose External for personal Gmail or accounts outside your Workspace organization. Internal is available for eligible Workspace organizations. For development, leave External in Testing and add the Gmail account you will connect under **Test users**.
5. In **Clients**, open the existing **Web application** client matching `GOOGLE_CLIENT_ID`. If none exists, create a client with application type Web application; its ID and secret go in the two existing local environment variable names below.
6. Under **Authorized JavaScript origins**, add `http://localhost:3000` with no path. This integration uses server-side authorization, so the origin entry alone does not resolve a callback mismatch.
7. Under **Authorized redirect URIs**, add `http://localhost:3000/api/integrations/gmail/callback` exactly, with no trailing slash. Preserve `http://localhost:3000/api/integrations/calendar/callback/google` and all existing Supabase or other working callback entries. Save. Scheme, host, port, path and trailing slash must match; localhost and 127.0.0.1 are different hosts.
8. In **Data Access → Add or remove scopes**, add `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/gmail.readonly`, and `https://www.googleapis.com/auth/gmail.send`. The authorization request uses the equivalent `email` identity scope. Keep Calendar's existing `calendar.events` and `calendar.calendarlist.readonly` declarations. Gmail does not request Calendar scopes or `gmail.modify`, full-mailbox deletion, or label-write access.
9. Save and allow configuration changes time to propagate. Open the CRM at **http://localhost:3000**, sign in, then Integrations → Email Configuration → View all → Gmail → Connect Gmail. Approve the read/send permissions yourself. Declined permissions are rejected without overwriting an existing connection.
10. After returning, the card shows the connected address and **Open Gmail**, which opens `/app/gmail`. A previous labels-only connection must be reconnected for the new permissions.

Source: [OAuth consent setup](https://developers.google.com/workspace/guides/configure-oauth-consent) and [web-server OAuth redirect requirements](https://developers.google.com/identity/protocols/oauth2/web-server).

## Existing local environment

The 2026-11-19 check found `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and a sufficiently long `INTEGRATIONS_ENCRYPTION_KEY` already configured. The Google client ID and secret currently come from `.env`; `.env.local` provides the encryption key and effective APP_URL. Both files were left unchanged. No secrets were printed or overwritten. `APP_URL` is already `http://localhost:3000`; `GOOGLE_GMAIL_REDIRECT_URI` is unset, which correctly derives the callback above.

If configuring another development machine, add missing values to the project root `.env.local` (beside package.json), without replacing working values:

```dotenv
APP_URL="http://localhost:3000"
GOOGLE_CLIENT_ID="<Web application client ID from Google Auth Platform > Clients>"
GOOGLE_CLIENT_SECRET="<secret belonging to that same client>"
INTEGRATIONS_ENCRYPTION_KEY="<existing shared encryption key, at least 32 characters>"
# Optional; normally leave unset:
# GOOGLE_GMAIL_REDIRECT_URI="http://localhost:3000/api/integrations/gmail/callback"
```

Never use NEXT_PUBLIC variables for secrets. Never replace an existing encryption key: encrypted integrations depend on it. On a fresh installation, generate a cryptographically random key in a password manager and paste it privately. Restart the dev server after environment changes. Supabase's Google sign-in credentials are separate from these application-server credentials. Next.js loads .env.local ahead of .env; shell environment values can also take precedence.

For production, configure a separate approved HTTPS APP_URL and matching HTTPS callback in Cloud. Do not change production settings as part of localhost setup. An optional Gmail callback override must use the same origin and `/api/integrations/gmail/callback` path so the session/state cookies reach it.

## Verification requirements and Testing-mode expiry

`gmail.send` is sensitive and `gmail.readonly` is restricted. Public external applications using these scopes generally need Google's OAuth verification, subject to Google's exceptions for testing, personal use and eligible internal apps. Restricted data handled by a server can require an additional security assessment even if message bodies are not persisted. Do not assume on-demand access exempts the app. See [Gmail scope classifications](https://developers.google.com/workspace/gmail/api/auth/scopes).

External apps in Testing normally receive refresh tokens that expire after seven days when requesting Gmail scopes. Reconnection after that expiry is expected and cannot be fixed by repeatedly refreshing a revoked token. See [Google token expiration](https://developers.google.com/identity/protocols/oauth2#expiration). Workspace administrators may also restrict third-party access.

## Implemented behavior

- Authorization code flow with PKCE, random state and a short-lived encrypted HttpOnly state cookie bound to the CRM user and workspace.
- Tokens encrypted with the existing AES-256-GCM integration storage; never returned to the browser. Expiring tokens refresh automatically, with one refresh-and-retry after a Gmail 401.
- Inbox and Sent pagination (20 per page), Gmail search within the chosen folder, individual MIME message reading, plain-text UTF-8 compose and threaded replies.
- Manual Refresh & sync re-fetches Gmail data. No background importer or local email-content database. No mail content in localStorage/sessionStorage. Responses and provider requests use no-store.
- Text displayed as escaped React content. HTML-only messages rendered in a sandboxed iframe with restrictive CSP; remote images and scripts blocked. Attachments are not offered as downloads.
- Send failures are not automatically retried after ambiguous network failures; check Sent before manually retrying. Only a definite authentication rejection triggers token refresh and retry.
- Disconnect deletes only this user's Gmail connection. It does not revoke the shared Google application grant, which could disconnect Calendar too. Google-wide revocation is available in Google Account permissions.
- No archive, deletion, label edits, mark-read, attachments, background sync or draft persistence are implemented; they are outside the requested mailbox features and would require additional decisions or permissions.

## Live acceptance checklist

Automated tests use fake Gmail responses and fake repository operations. They do not prove that the Cloud client is configured or that a real email was delivered.

1. Connect through Google, approve scopes, and confirm the correct Gmail address appears.
2. Open Gmail, load Inbox, select an email and compare sender, subject, date and body to Gmail.
3. Search in Inbox, switch to Sent, paginate, and Refresh & sync.
4. With the owner's approval, send a clearly labeled test email to an approved account. Confirm it in Sent and at the recipient. Reply to an existing test email and verify it stays in the correct Gmail thread.
5. Verify an expired access token refreshes without exposing token material (automated tests cover expiry, 401 retry and revoked refresh tokens; do not manually paste tokens into logs).
6. Disconnect and confirm mailbox access ends while Google Calendar remains connected. Reconnect and verify again.
7. Cancel consent and confirm a safe error; a callback with missing or mismatched state must never store credentials.

The real consent, delivery, reply and disconnect checks require a successful Cloud configuration and an authorized account. Do not mark these passed based only on mock tests.

## Local verification on 2026-11-19

125 tests passed across 12 Gmail, Calendar, Outlook and integration-repository suites. TypeScript no-emit and targeted ESLint checks passed. Browser checks confirmed the disconnected mailbox page and rejection of an invalid OAuth callback. A fresh reviewer examined the mail/token implementation; reported reply-recipient, MIME-subject and send-bookkeeping issues were fixed and regression-tested. Live consent, mailbox synchronization, delivery, replies and disconnect remain pending manual Google Cloud configuration and user approval for test mail.
