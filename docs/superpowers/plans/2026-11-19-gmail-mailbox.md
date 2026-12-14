# Gmail mailbox implementation plan

Goal: extend the existing encrypted Gmail connection into an on-demand personal mailbox, as explicitly requested in the chat.

Architecture: preserve tenant resolution, IntegrationConnectionRepository and AES-GCM storage. Gmail-only API adapter, service and authenticated routes; client mailbox at /app/gmail linked from Integrations. No message persistence, no schema migration or new dependencies. Keep all other providers intact.

Root cause: reproduced Google's redirect_uri_mismatch for http://localhost:3000/api/integrations/gmail/callback. APP_URL is correct; Google Cloud must register this URI for the configured client. No credentials need overwriting.

- [x] OAuth: request openid/email plus gmail.readonly and gmail.send, validate Gmail callback configuration, show the exact URI in setup guidance, preserve PKCE/state/user/workspace checks. Test scopes, URI validation and callback failures.
- [x] Mail API: list paginated Inbox/Sent/search metadata, fetch full MIME body on selection, send UTF-8 plain text, reply using server-fetched headers and thread ID. Bound inputs, disallow header injection, isolate HTML rendering, never log mail or tokens. Test MIME, threading, errors and pagination.
- [x] Service/routes: tenant-scoped tokens, proactive refresh and one 401 retry, no automatic retry of ambiguous sends, safe no-store JSON, same-origin mutations, validation and error statuses. Test encryption, missing scopes, refresh failures, tenant isolation, disconnect.
- [x] UI: connected address/status, mailbox link, Inbox/Sent/search/pagination, safe reader, compose/reply, refresh, disconnect and actionable reconnect messages. Guard stale async responses.
- [ ] Verify: relevant Vitest regression suites, TypeScript, lint affected files, browser checks. Live Google consent and external test sends require user participation/approval; distinguish mocked tests from live verification.
- [x] Update docs/google-integrations-setup.md and .env.example with manual Cloud setup, scopes, verification and testing steps.

Rulings: work in the existing checkout because all Gmail implementation is uncommitted here and the user requests fixes to this running project. Preserve unrelated changes; do not commit them. Manual refresh means refetch the latest provider data, not background persistence. No attachments, delete/archive, mark-read or HTML composition requested.

Verification ledger: 125 relevant tests passed; targeted lint passed; browser disconnected page and invalid-state callback verified. Independent review findings fixed with regressions. Google client registration remains manual; user answered that it is not yet updated. No live sends or external settings changes performed. Environment provenance: client ID/secret in .env; encryption key and APP_URL in .env.local; neither changed.
