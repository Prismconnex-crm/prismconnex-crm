import { AutomationService } from '@/services/automation.service';
import { automationError, automationRead, automationTenant, readJson } from '@/lib/automation/http';
import { jsonOk } from '@/lib/http/response';
import { validateBody } from '@/lib/http/validate';
import { RuleUpdateSchema } from '@/models/automation';

export const dynamic = 'force-dynamic';
type Params = { params: { id: string } };

export async function GET(_request: Request, { params }: Params) {
  try { return automationRead(await AutomationService.get(await automationTenant(), params.id)); }
  catch (error) { return automationError(error); }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const tenant = await automationTenant();
    return jsonOk(await AutomationService.update(tenant, params.id, validateBody(RuleUpdateSchema, await readJson(request))));
  } catch (error) { return automationError(error); }
}

export async function DELETE(_request: Request, { params }: Params) {
  try { await AutomationService.remove(await automationTenant(), params.id); return jsonOk({ ok: true }); }
  catch (error) { return automationError(error); }
}
