import { jsonOk } from '@/lib/http/response';
import { sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';
export const dynamic = 'force-dynamic';
// Independent of Sequence tables: integrations can be fixed even before migration.
export async function GET() {
  try {
    const tenant = await sequenceTenant();
    return jsonOk({ senders: await SequenceService.senders(tenant), dispatcherEnabled: sequenceDispatcherEnabled() }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) { return sequenceError(error); }
}
