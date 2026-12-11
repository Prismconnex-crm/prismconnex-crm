import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';

/** activate | publish | pause | resume | duplicate | restore */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    return jsonOk(await SequenceGraphService.action(await sequenceTenant(), params.id, await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}
