import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { SequenceService } from '@/services/sequence.service';
export const dynamic = 'force-dynamic';
export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    await SequenceService.remove(await sequenceTenant(), params.id);
    return jsonOk({ ok: true });
  } catch (error) {
    return sequenceError(error);
  }
}
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const tenant = await sequenceTenant();
    return jsonOk(await SequenceRepository.detail(tenant.workspaceId, params.id), 200, {
      'Cache-Control': 'private, no-store',
    });
  } catch (error) {
    return sequenceError(error);
  }
}
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    return jsonOk(
      await SequenceService.save(await sequenceTenant(), await sequenceBody(request), params.id)
    );
  } catch (error) {
    return sequenceError(error);
  }
}
