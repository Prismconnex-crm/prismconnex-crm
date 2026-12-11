import { AutomationService } from '@/services/automation.service';
import { automationError, automationRead, automationTenant, readJson } from '@/lib/automation/http';
import { jsonOk } from '@/lib/http/response';
import { validateBody } from '@/lib/http/validate';
import { RuleInputSchema } from '@/models/automation';

export const dynamic = 'force-dynamic';

export async function GET() {
  try { return automationRead(await AutomationService.overview(await automationTenant())); }
  catch (error) { return automationError(error); }
}

export async function POST(request: Request) {
  try {
    const tenant = await automationTenant();
    return jsonOk(await AutomationService.create(tenant, validateBody(RuleInputSchema, await readJson(request))), 201);
  } catch (error) { return automationError(error); }
}
