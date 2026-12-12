import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceInsightsService } from '@/services/sequence-insights.service';
export const dynamic = 'force-dynamic';

/** Contacts with an email at the companies this workspace saved. */
export async function GET(request: NextRequest) {
  try {
    const q = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 120);
    return jsonOk({ contacts: await SequenceInsightsService.companyContacts(await sequenceTenant(), q) });
  } catch (error) {
    return sequenceError(error);
  }
}
