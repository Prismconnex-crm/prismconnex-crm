import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const tenant = await sequenceTenant();
    return jsonOk(
      {
        sequences: await SequenceRepository.list(tenant.workspaceId),
        senders: await SequenceService.senders(tenant),
        userId: tenant.userId,
        role: tenant.role,
        dispatcherEnabled: sequenceDispatcherEnabled(),
      },
      200,
      { 'Cache-Control': 'private, no-store' }
    );
  } catch (error) {
    return sequenceError(error);
  }
}
export async function POST(request: NextRequest) {
  try {
    return jsonOk(
      await SequenceService.save(await sequenceTenant(), await sequenceBody(request)),
      201
    );
  } catch (error) {
    return sequenceError(error);
  }
}
