# Microsoft Outlook integration setup

The CRM uses one Microsoft Entra application for both personal Outlook.com accounts and Microsoft 365 work or school accounts. OAuth tokens remain on the server and are encrypted with the existing integration encryption key.

## 1. Configure the Entra application

1. In the Microsoft Entra admin center, create or select an app registration.
2. Set **Supported account types** to **Accounts in any organizational directory and personal Microsoft accounts**.
3. Under **Authentication**, add a **Web** redirect URI that exactly matches the local app URL:
   - If `APP_URL=http://localhost:3000`, register `http://localhost:3000/api/integrations/calendar/callback/microsoft`.
   - If you run the CRM on port `3001`, set `APP_URL=http://localhost:3001` and register `http://localhost:3001/api/integrations/calendar/callback/microsoft`.
4. Under **API permissions**, add these **delegated Microsoft Graph** permissions: `User.Read`, `Calendars.ReadWrite`, `Mail.Read`, and `Mail.Send`. The app requests `Mail.Read` when the mailbox is first opened and `Mail.Send` only when a user first sends or replies. Do not add `Mail.ReadWrite`.
5. Create a client secret under **Certificates & secrets** and copy its value while Entra shows it.

For production, register the matching HTTPS callback URL for the production `APP_URL` as well. Admin consent policies may require an administrator to approve delegated permissions for organizational accounts.

## 2. Set local environment variables

Copy the secret values into the ignored `.env.local` file at the project root. Do not commit them or expose them in `NEXT_PUBLIC_*` variables.

```dotenv
APP_URL="http://localhost:3001"
MICROSOFT_CLIENT_ID="<Application (client) ID>"
MICROSOFT_CLIENT_SECRET="<client secret value>"
# Optional; defaults to `${APP_URL}/api/integrations/calendar/callback/microsoft`
# MICROSOFT_CALENDAR_REDIRECT_URI="http://localhost:3001/api/integrations/calendar/callback/microsoft"
INTEGRATIONS_ENCRYPTION_KEY="<random string of at least 32 characters>"
```

Keep the existing `INTEGRATIONS_ENCRYPTION_KEY` stable: rotating it makes already stored integration tokens unreadable and requires reconnecting accounts. Restart `npm run dev` after changing environment values.

## 3. Connect and test

1. Sign in to PrismConnex and open **Integrations → Email Configuration**.
2. Choose **Connect** beside **Outlook Mail** for a personal account or **Microsoft 365** for a work/school account. Calendar consent is requested first.
3. Open `/app/outlook`. The first mailbox visit asks for `Mail.Read`; approve it to load Inbox and Sent.
4. Compose a message or reply. The first send asks for the separate `Mail.Send` consent. Sending is an actual email operation, so use a test mailbox and a recipient you control.
5. Use **Sync Now** to fetch the first Inbox page and upcoming calendar events. The connection panel shows the last successful mail and calendar fetch times.
6. Use the Outlook Calendar panel to create, edit, or delete events in the connected Microsoft calendar. Event changes are written directly to Microsoft Graph. Use a test calendar for write tests.
7. Disconnect from Integrations only after confirming the prompt. The CRM retains the connection record and timestamps but clears its encrypted token values.

If you need to test account switching, disconnect the current Microsoft account before authorizing another account for that provider. The OAuth callback refuses to overwrite a different active Microsoft account ID.

## 4. Troubleshooting

- **Setup needed / not configured:** verify the client ID, client secret, and encryption key names and restart the server.
- **Redirect mismatch:** make `APP_URL` (or `MICROSOFT_CALENDAR_REDIRECT_URI`) exactly match the registered Entra Web redirect URI, including port and scheme.
- **Permission required:** authorize the requested capability from the relevant Outlook page. Mail and calendar grants are incremental.
- **Database migration:** check with `npx prisma migrate status --schema prisma/schema.prisma`; apply only the additive Outlook metadata migration when it is the only pending migration.
