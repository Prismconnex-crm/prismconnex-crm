import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceGraphService } from '@/services/sequence-graph.service';
export const dynamic = 'force-dynamic';

/** Creates a conditional (graph) sequence draft. */
export async function POST(request: NextRequest) {
  try {
    return jsonOk(await SequenceGraphService.create(await sequenceTenant(), await sequenceBody(request)), 201);
  } catch (error) {
    return sequenceError(error);
  }
}
