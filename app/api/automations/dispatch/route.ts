import { timingSafeEqual } from 'node:crypto';
import { AutomationService } from '@/services/automation.service';
import { automationError } from '@/lib/automation/http';
import { jsonOk } from '@/lib/http/response';
import { UnauthorizedError } from '@/lib/http/errors';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export async function POST(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim();
    const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
    if (!secret || Buffer.byteLength(secret) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied))) throw new UnauthorizedError();
    return jsonOk(await AutomationService.dispatch());
  } catch (error) { return automationError(error); }
}
