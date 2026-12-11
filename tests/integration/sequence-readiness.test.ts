import { describe, expect, it } from 'vitest';
import { senderReadiness } from '@/lib/sequences/readiness';
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE } from '@/lib/integrations/gmail/oauth';
describe('sequence mailbox requirements', () => {
  it('requires a connected account with both permissions', () => {
    expect(senderReadiness('outlook', null)).toMatchObject({ ready: false, connected: false, readAccess: false, sendAccess: false });
    expect(senderReadiness('outlook', { status: 'connected', accountEmail: 'sample@example.test', scopes: 'Mail.Read' })).toMatchObject({ ready: false, readAccess: true, sendAccess: false });
    expect(senderReadiness('outlook', { status: 'connected', accountEmail: 'sample@example.test', scopes: 'Mail.Read Mail.Send' }).ready).toBe(true);
  });
  it('recognizes Microsoft fully qualified scopes', () => {
    expect(senderReadiness('microsoft365', { status: 'connected', accountEmail: 'sample@example.test', scopes: 'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send' }).ready).toBe(true);
  });
  it('requires reconnection for expired accounts despite existing grants', () => {
    expect(senderReadiness('gmail', { status: 'expired', accountEmail: 'sample@example.test', scopes: `${GMAIL_READ_SCOPE} ${GMAIL_SEND_SCOPE}` })).toMatchObject({ ready: false, connected: false, readAccess: true, sendAccess: true });
  });
  it('preserves the existing transient Gmail error recovery behavior', () => {
    expect(senderReadiness('gmail', { status: 'error', lastError: 'rate_limited', accountEmail: 'sample@example.test', scopes: `${GMAIL_READ_SCOPE} ${GMAIL_SEND_SCOPE}` }).ready).toBe(true);
  });
});
