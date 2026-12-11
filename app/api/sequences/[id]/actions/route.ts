import { NextRequest } from 'next/server';
import { z } from 'zod';
import { BadRequestError } from '@/lib/http/errors';
import { jsonOk } from '@/lib/http/response';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { SequenceService } from '@/services/sequence.service';
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const tenant = await sequenceTenant();
    const parsed = z
      .object({
        action: z.enum([
          'preview',
          'launch',
          'pause',
          'resume',
          'test',
          'duplicate',
          'stop',
          'suppress',
        ]),
        recipientId: z.string().max(200).optional(),
        previewIndex: z.number().int().min(0).max(10_000).optional(),
      })
      .safeParse(await sequenceBody(request));
    if (!parsed.success) throw new BadRequestError('Invalid sequence action');
    const result = await SequenceService.action(
      tenant,
      params.id,
      parsed.data.action,
      parsed.data.recipientId,
      { previewIndex: parsed.data.previewIndex }
    );
    return jsonOk({ ok: true, result });
  } catch (error) {
    return sequenceError(error);
  }
}
