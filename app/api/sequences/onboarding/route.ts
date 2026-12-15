import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceOnboardingService } from '@/services/sequence-onboarding.service';
export const dynamic = 'force-dynamic';

/** Getting-started progress (eight steps) and the help center, computed from live state. */
export async function GET() {
  try {
    return jsonOk(await SequenceOnboardingService.status(await sequenceTenant()), 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    return sequenceError(error);
  }
}

/** { action: 'select', sequenceId } chooses the tracked sequence; { action: 'activity_reviewed', sequenceId } records step 8. */
export async function POST(request: NextRequest) {
  try {
    return jsonOk(await SequenceOnboardingService.act(await sequenceTenant(), await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}
