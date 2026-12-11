import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';
type Ctx = { params: { id: string } };

export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    return jsonOk(await SequenceGraphService.detail(await sequenceTenant(), params.id), 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    return sequenceError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    return jsonOk(await SequenceGraphService.save(await sequenceTenant(), params.id, await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    await SequenceGraphService.remove(await sequenceTenant(), params.id);
    return jsonOk({ ok: true });
  } catch (error) {
    return sequenceError(error);
  }
}
