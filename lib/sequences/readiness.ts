import type { SequenceProvider } from '@/models/sequence';
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE } from '@/lib/integrations/gmail/oauth';
import { hasMicrosoftScope } from '@/lib/integrations/calendar/providers';

export type SenderState = 'connected' | 'not_connected' | 'expired' | 'error';

export function senderReadiness(provider: SequenceProvider, row: { status: string; accountEmail?: string | null; scopes?: string | null; lastError?: string | null } | null) {
  const scopes = row?.scopes || '';
  const recoverable = provider === 'gmail' && row?.status === 'error' && ['provider_api_failed', 'rate_limited'].includes(row.lastError || '');
  const connected = Boolean((row?.status === 'connected' || recoverable) && row?.accountEmail);
  const readAccess = provider === 'gmail' ? scopes.split(/\s+/).includes(GMAIL_READ_SCOPE) : hasMicrosoftScope(scopes, 'Mail.Read');
  const sendAccess = provider === 'gmail' ? scopes.split(/\s+/).includes(GMAIL_SEND_SCOPE) : hasMicrosoftScope(scopes, 'Mail.Send');
  // Why it is not usable, for the onboarding guide and troubleshooting: an expired or failing
  // authorization needs reconnecting, which is different from never having connected.
  const state: SenderState = !row || row.status === 'disconnected' ? 'not_connected' : row.status === 'expired' ? 'expired' : connected ? 'connected' : 'error';
  return { connected, readAccess, sendAccess, ready: connected && readAccess && sendAccess, state, lastError: state === 'error' || state === 'expired' ? row?.lastError ?? null : null };
}
