import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceInsightsService } from '@/services/sequence-insights.service';
export const dynamic = 'force-dynamic';

/** Exhibitor contacts with a usable email for one Find Shows event, optionally filtered. */
export async function GET(request: NextRequest) {
  try {
    const p = request.nextUrl.searchParams;
    const cut = (name: string) => (p.get(name) ?? '').trim().slice(0, 120) || undefined;
    const contacts = await SequenceInsightsService.eventContacts(await sequenceTenant(), {
      slug: (p.get('slug') ?? '').slice(0, 200), jobTitle: cut('jobTitle'), country: cut('country'), industry: cut('industry'),
    });
    return jsonOk({ contacts });
  } catch (error) {
    return sequenceError(error);
  }
}
