import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceRepository } from '@/repositories/sequence.repository';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const tenant = await sequenceTenant();
    return jsonOk(
      await SequenceRepository.candidates(
        tenant.workspaceId,
        (request.nextUrl.searchParams.get('q') ?? '').slice(0, 100)
      ),
      200,
      { 'Cache-Control': 'private, no-store' }
    );
  } catch (error) {
    return sequenceError(error);
  }
}
