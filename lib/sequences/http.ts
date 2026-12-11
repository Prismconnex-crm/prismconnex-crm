import { resolveTenant } from '@/lib/auth/tenant';
import { ApiError, UnauthorizedError, BadRequestError } from '@/lib/http/errors';
import { jsonError } from '@/lib/http/response';

export async function sequenceTenant() {
  const tenant = await resolveTenant();
  if (!tenant) throw new UnauthorizedError();
  return tenant;
}
export async function sequenceBody(request: Request) {
  const text = await request.text();
  if (text.length > 500000) throw new BadRequestError('Sequence is too large');
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequestError('Invalid JSON request');
  }
}
export function sequenceError(error: unknown) {
  const db = error as { code?: string; meta?: { code?: string } };
  if (
    db.code === 'P2021' ||
    db.code === 'P2022' ||
    (db.code === 'P2010' && ['42P01', '42703'].includes(db.meta?.code ?? ''))
  ) {
    return jsonError(
      new ApiError(
        'Sequence Studio needs its database update before drafts can be saved. Ask your administrator to apply the Sequence Studio migration.',
        503
      )
    );
  }
  return jsonError(error);
}
