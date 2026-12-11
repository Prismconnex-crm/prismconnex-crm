import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { BadRequestError } from '@/lib/http/errors';
import { sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';

/** Step history for one recipient (?recipientId=). */
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const recipientId = request.nextUrl.searchParams.get('recipientId');
    if (!recipientId || recipientId.length > 200) throw new BadRequestError('Choose a recipient');
    return jsonOk({ logs: await SequenceGraphService.history(await sequenceTenant(), params.id, recipientId) }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    return sequenceError(error);
  }
}
