import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';
type Ctx = { params: { id: string } };

/** Enrolls leads or contacts into an active sequence. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    return jsonOk(await SequenceGraphService.enroll(await sequenceTenant(), params.id, await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}

/** retry | skip | stop one recipient. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    return jsonOk(await SequenceGraphService.recipientAction(await sequenceTenant(), params.id, await sequenceBody(request)));
  } catch (error) {
    return sequenceError(error);
  }
}
