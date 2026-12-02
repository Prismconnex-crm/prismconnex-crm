# Gmail and Google Calendar connections

The user chose account connection only, without inbox reading or sending. Keep the existing Google Calendar integration and add a Gmail card with connect, check, reconnect and disconnect controls, account email, and honest setup/error states.

Reuse Google credentials, PKCE/token exchange, encrypted token storage, and tenant resolution. Store Gmail under provider `gmail`, category `email`, separately from Calendar's `google` record. Use a dedicated Gmail callback and state cookie. Request identity and `gmail.labels` only, verifying access with labels.list before saving. Never expose tokens to the browser. Disconnect removes Gmail's local credentials without revoking a shared Google grant that could break Calendar.

Alternatives: sharing one connection row risks overwriting calendar grants; building inbox/send features is outside the user's selected scope. A separate Gmail connection reuses existing infrastructure without a schema migration. Preserve existing uncommitted work and implement in the running checkout so the requested page updates.

Google credentials are missing from the effective local environment. Document both callbacks and required APIs; live consent remains dependent on configuration and the user's Google sign-in.
