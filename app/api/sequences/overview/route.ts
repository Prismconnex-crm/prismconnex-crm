import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceInsightsService } from '@/services/sequence-insights.service';
export const dynamic = 'force-dynamic';

/** Dashboard: metrics, the filtered sequence list, scheduler health and mailboxes. */
export async function GET(request: NextRequest) {
  try {
    const params = Object.fromEntries(request.nextUrl.searchParams);
    return jsonOk(await SequenceInsightsService.overview(await sequenceTenant(), params), 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    return sequenceError(error);
  }
}
