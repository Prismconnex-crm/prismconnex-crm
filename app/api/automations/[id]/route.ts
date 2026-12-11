import { AutomationService } from '@/services/automation.service';
import { automationError, automationTenant } from '@/lib/automation/http';
import { jsonOk } from '@/lib/http/response';
import { validateBody } from '@/lib/http/validate';
import { AutomationUpdateSchema } from '@/models/automation';
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const tenant = await automationTenant();
    return jsonOk(await AutomationService.save(tenant, validateBody(AutomationUpdateSchema, await request.json().catch(() => null)), params.id));
  } catch (error) { return automationError(error); }
}
export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  try { await AutomationService.remove(await automationTenant(), params.id); return jsonOk({ ok: true }); }
  catch (error) { return automationError(error); }
}
