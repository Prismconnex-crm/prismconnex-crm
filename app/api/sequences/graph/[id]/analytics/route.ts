import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';
type Ctx = { params: { id: string } };

/** ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive); defaults to the last 30 days. */
export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const p = request.nextUrl.searchParams;
    return jsonOk(await SequenceGraphService.analytics(await sequenceTenant(), params.id, { from: p.get('from'), to: p.get('to') }), 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    return sequenceError(error);
  }
}
