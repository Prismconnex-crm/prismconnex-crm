import { NextRequest } from 'next/server';
import { jsonOk } from '@/lib/http/response';
import { BadRequestError, ApiError } from '@/lib/http/errors';
import { authorize, Role } from '@/lib/rbac/authorize';
import { sequenceBody, sequenceError, sequenceTenant } from '@/lib/sequences/http';
import { AiDraftRequestSchema, draftToGraph, generateDraft } from '@/lib/sequences/ai-draft';
import { enforceSequenceLimit } from '@/lib/sequences/rate-limit';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Returns a draft graph for review; it creates nothing and sends nothing. */
export async function POST(request: NextRequest) {
  try {
    const tenant = await sequenceTenant();
    authorize(tenant, Role.SALES_REP);
    if (!process.env.ANTHROPIC_API_KEY) throw new ApiError('AI drafting is not configured on this server (ANTHROPIC_API_KEY).', 503);
    const parsed = AiDraftRequestSchema.safeParse(await sequenceBody(request));
    if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((i) => i.message).join('; '));
    enforceSequenceLimit('ai-draft', tenant.userId);
    let draft;
    try { draft = await generateDraft(parsed.data); }
    catch (error) { throw new ApiError(error instanceof Error ? error.message : 'AI drafting failed', 502); }
    return jsonOk({ name: draft.name, graph: draftToGraph(draft, parsed.data.includeCallTask) });
  } catch (error) {
    return sequenceError(error);
  }
}
