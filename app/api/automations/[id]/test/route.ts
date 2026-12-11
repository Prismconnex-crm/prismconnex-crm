import { AutomationService } from '@/services/automation.service';
import { automationError, automationTenant, readJson } from '@/lib/automation/http';
import { jsonOk } from '@/lib/http/response';
import { validateBody } from '@/lib/http/validate';
import { TestRunSchema } from '@/models/automation';

export const dynamic = 'force-dynamic';

/** Dry run against a real lead: every action is simulated, nothing is written or sent. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const tenant = await automationTenant();
    const { leadId } = validateBody(TestRunSchema, await readJson(request));
    return jsonOk(await AutomationService.testRun(tenant, params.id, leadId));
  } catch (error) { return automationError(error); }
}
