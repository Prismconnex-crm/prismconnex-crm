import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';
type Ctx = { params: { id: string } };

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    return jsonOk(await SequenceGraphService.importProspects(await sequenceTenant(), params.id, await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}
