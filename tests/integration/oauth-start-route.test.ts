import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/auth/oauth/[provider]/route';

// Keep URL generation and PKCE real; avoid loading database-backed account services.
vi.mock('@/services/auth.service', async () => {
  const auth = await import('@/lib/supabase/gotrue');
  return { AuthService: { startOAuth(provider: 'google' | 'microsoft', redirectTo: string) {
    const codeVerifier = auth.createCodeVerifier();
    return { codeVerifier, authorizeUrl: auth.buildAuthorizeUrl({ provider, redirectTo,
      codeChallenge: auth.createCodeChallenge(codeVerifier) }) };
  } } };
});
vi.mock('@/lib/supabase/gotrue', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase/gotrue')>(),
  isProviderEnabled: async () => true,
}));
afterEach(() => vi.unstubAllEnvs());

describe('OAuth start redirect origin', () => {
  it.each([
    ['google', 'http://localhost:3000', 'http://localhost:3001'],
    ['google', 'http://localhost:3001', 'http://localhost:3000'],
    ['microsoft', 'http://localhost:3001', 'http://localhost:3000'],
  ])('keeps %s login on %s even when APP_URL is %s', async (provider, origin, configured) => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_URL', configured);
    vi.stubEnv('SUPABASE_URL', 'https://example-project.supabase.co');
    vi.stubEnv('SUPABASE_ANON_KEY', 'test-key');
    const response = await GET(new NextRequest(`${origin}/api/auth/oauth/${provider}`), { params: { provider } });
    const url = new URL(response.headers.get('location')!);
    expect(url.origin).toBe('https://example-project.supabase.co');
    expect(url.searchParams.get('redirect_to')).toBe(`${origin}/auth/callback`);
    expect(url.searchParams.get('provider')).toBe(provider === 'microsoft' ? 'azure' : 'google');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
  });

  it('preserves the configured public origin behind a production proxy', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://crm.example.com');
    vi.stubEnv('SUPABASE_URL', 'https://example-project.supabase.co');
    vi.stubEnv('SUPABASE_ANON_KEY', 'test-key');
    const response = await GET(new NextRequest('http://localhost:3001/api/auth/oauth/google'), { params: { provider: 'google' } });
    expect(new URL(response.headers.get('location')!).searchParams.get('redirect_to')).toBe('https://crm.example.com/auth/callback');
  });
});
