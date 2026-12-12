import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';
type Ctx = { params: { id: string } };

/** One page of recipients: ?q=&status=&page=&pageSize= */
export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const query = Object.fromEntries(request.nextUrl.searchParams);
    return jsonOk(await SequenceGraphService.recipientPage(await sequenceTenant(), params.id, query), 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    return sequenceError(error);
  }
}

/** Enrolls leads or contacts into an active sequence. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    return jsonOk(await SequenceGraphService.enroll(await sequenceTenant(), params.id, await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}

/** retry | skip | stop one recipient, or pause | resume | stop many ({ recipientIds }). */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const tenant = await sequenceTenant();
    const body = await sequenceBody(request);
    const bulk = body && typeof body === 'object' && Array.isArray((body as { recipientIds?: unknown }).recipientIds);
    return jsonOk(bulk ? await SequenceGraphService.bulkRecipients(tenant, params.id, body) : await SequenceGraphService.recipientAction(tenant, params.id, body));
  } catch (error) {
    return sequenceError(error);
  }
}
