import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasIncomingSince as gmailIncoming } from '@/lib/integrations/gmail/api';
import { hasIncomingSince as outlookIncoming } from '@/lib/integrations/outlook/api';
afterEach(() => vi.unstubAllGlobals());
describe('sequence reply detection', () => {
  it('searches Gmail across folders, including archived replies', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ messages: [{ id: 'reply' }] })));
    vi.stubGlobal('fetch', fetcher);
    expect(await gmailIncoming('token', 'ana@example.com', new Date('2026-12-01T00:00:00Z'))).toBe(
      true
    );
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(url.searchParams.has('labelIds')).toBe(false);
    expect(url.searchParams.get('q')).toContain('from:ana@example.com');
    expect(url.searchParams.get('q')).toContain('after:1796083200');
  });
  it('filters Outlook by exact sender and time, without restricting to inbox', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ value: [] })));
    vi.stubGlobal('fetch', fetcher);
    expect(
      await outlookIncoming('token', 'ana@example.com', new Date('2026-12-01T00:00:00Z'))
    ).toBe(false);
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(url.pathname).toBe('/v1.0/me/messages');
    expect(url.searchParams.get('$filter')).toContain(
      "from/emailAddress/address eq 'ana@example.com'"
    );
    expect(url.searchParams.get('$filter')).toContain(
      'receivedDateTime ge 2026-12-01T00:00:00.000Z'
    );
  });
  it('does not treat a provider failure as no reply', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(gmailIncoming('token', 'ana@example.com', new Date())).rejects.toThrow();
    await expect(outlookIncoming('token', 'ana@example.com', new Date())).rejects.toThrow();
  });
});
