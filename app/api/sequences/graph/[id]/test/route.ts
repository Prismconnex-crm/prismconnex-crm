import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
import { enforceSequenceLimit } from '@/lib/sequences/rate-limit';
export const dynamic = 'force-dynamic';
type Ctx = { params: { id: string } };

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const tenant = await sequenceTenant();
    enforceSequenceLimit('test-send', tenant.userId);
    return jsonOk(await SequenceGraphService.test(tenant, params.id, await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}
