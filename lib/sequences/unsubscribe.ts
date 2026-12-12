import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Stateless, signed unsubscribe links: the token names the workspace and the
 * address, and is HMAC-signed with SEQUENCE_UNSUBSCRIBE_SECRET, so nobody can
 * unsubscribe someone else by editing a URL. Without APP_URL and the secret the
 * feature is off and emails keep the "reply to stop" line.
 */

type Payload = { w: string; e: string };

function secret() {
  const value = process.env.SEQUENCE_UNSUBSCRIBE_SECRET?.trim() ?? '';
  return value.length >= 32 ? value : null;
}

function baseUrl() {
  const value = process.env.APP_URL?.trim();
  if (!value) return null;
  try { return new URL(value).origin; } catch { return null; }
}

export function unsubscribeConfigured() {
  return Boolean(secret() && baseUrl());
}

function sign(body: string, key: string) {
  return createHmac('sha256', key).update(body).digest('base64url');
}

export function unsubscribeToken(workspaceId: string, email: string): string | null {
  const key = secret();
  if (!key) return null;
  const body = Buffer.from(JSON.stringify({ w: workspaceId, e: email.trim().toLowerCase() } satisfies Payload)).toString('base64url');
  return `${body}.${sign(body, key)}`;
}

export function unsubscribeUrl(workspaceId: string, email: string): string | null {
  const base = baseUrl();
  const token = unsubscribeToken(workspaceId, email);
  return base && token ? `${base}/api/sequences/unsubscribe?t=${encodeURIComponent(token)}` : null;
}

export function verifyUnsubscribeToken(token: string): Payload | null {
  const key = secret();
  if (!key || token.length > 2000) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(body, key));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
    if (typeof payload.w !== 'string' || typeof payload.e !== 'string' || !payload.w || !payload.e.includes('@')) return null;
    return payload;
  } catch {
    return null;
  }
}
