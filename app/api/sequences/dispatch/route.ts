import { timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { UnauthorizedError } from '@/lib/http/errors';
import { sequenceError } from '@/lib/sequences/http';
import { SequenceDispatchService } from '@/services/sequence-dispatch.service';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export async function POST(request: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET?.trim() ?? '',
      supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    const a = Buffer.from(secret),
      b = Buffer.from(supplied);
    if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedError();
    return jsonOk(await SequenceDispatchService.dispatch());
  } catch (error) {
    return sequenceError(error);
  }
}
