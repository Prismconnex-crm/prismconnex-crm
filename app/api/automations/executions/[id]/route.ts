import { AutomationService } from '@/services/automation.service';
import { automationError, automationRead, automationTenant, readJson } from '@/lib/automation/http';
import { BadRequestError } from '@/lib/http/errors';
import { jsonOk } from '@/lib/http/response';
import { validateBody } from '@/lib/http/validate';
import { ExecutionActionSchema } from '@/models/automation';

export const dynamic = 'force-dynamic';
type Params = { params: { id: string } };

export async function GET(_request: Request, { params }: Params) {
  try { return automationRead(await AutomationService.execution(await automationTenant(), params.id)); }
  catch (error) { return automationError(error); }
}

/** approve | reject a waiting step (needs nodeId), or retry a failed execution. */
export async function POST(request: Request, { params }: Params) {
  try {
    const tenant = await automationTenant();
    const body = validateBody(ExecutionActionSchema, await readJson(request));
    if (body.action === 'retry') { await AutomationService.retry(tenant, params.id); return jsonOk({ ok: true }); }
    if (!body.nodeId) throw new BadRequestError('nodeId is required to approve or reject a step');
    await AutomationService.decide(tenant, params.id, body.nodeId, body.action === 'approve');
    return jsonOk({ ok: true });
  } catch (error) { return automationError(error); }
}
