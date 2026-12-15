import { ApiError } from '@/lib/http/errors';

/**
 * Per-user sliding-window limits for the Sequence Studio endpoints that cost
 * money or send mail (AI drafts, test sends). Process-local like the
 * assistant's limiter: it stops accidental loops and double clicks, it is not a
 * billing control, and on several server instances each gets its own window.
 */
const LIMITS = {
  'ai-draft': { max: 10, windowMs: 60 * 60_000, label: 'AI drafts' },
  'test-send': { max: 5, windowMs: 10 * 60_000, label: 'test emails' },
} as const;
export type SequenceLimit = keyof typeof LIMITS;

const hits = new Map<string, number[]>();

/** Records one use, or throws a 429 when the user has used up the window. */
export function enforceSequenceLimit(kind: SequenceLimit, userId: string, now = Date.now()) {
  const { max, windowMs, label } = LIMITS[kind];
  const key = `${kind}:${userId}`;
  const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
  if (recent.length >= max) {
    const retryMinutes = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 60_000));
    hits.set(key, recent);
    throw new ApiError(`Too many ${label}. Try again in ${retryMinutes} minute${retryMinutes === 1 ? '' : 's'}.`, 429);
  }
  recent.push(now);
  hits.set(key, recent);
}

export function resetSequenceLimits() {
  hits.clear();
}
