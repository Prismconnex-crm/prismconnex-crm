import { AutomationService } from '@/services/automation.service';
import { automationError, automationTenant } from '@/lib/automation/http';
import { jsonOk } from '@/lib/http/response';
import { validateBody } from '@/lib/http/validate';
import { AutomationInputSchema } from '@/models/automation';
export const dynamic = 'force-dynamic';
export async function GET() {
  try { return jsonOk(await AutomationService.overview(await automationTenant()), 200, { 'Cache-Control': 'private, no-store' }); }
  catch (error) { return automationError(error); }
}
export async function POST(request: Request) {
  try {
    const tenant = await automationTenant();
    return jsonOk(await AutomationService.save(tenant, validateBody(AutomationInputSchema, await request.json().catch(() => null))), 201);
  } catch (error) { return automationError(error); }
}
