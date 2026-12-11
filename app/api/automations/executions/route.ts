import { z } from 'zod';
import { AutomationService } from '@/services/automation.service';
import { automationError, automationRead, automationTenant } from '@/lib/automation/http';
import { validateBody } from '@/lib/http/validate';
import { EXECUTION_STATUSES } from '@/models/automation';

export const dynamic = 'force-dynamic';

const Query = z.object({
  ruleId: z.string().min(1).max(200).optional(),
  status: z.enum(EXECUTION_STATUSES as [string, ...string[]]).optional(),
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export async function GET(request: Request) {
  try {
    const tenant = await automationTenant();
    const query = validateBody(Query, Object.fromEntries(new URL(request.url).searchParams));
    return automationRead(await AutomationService.executions(tenant, query as Parameters<typeof AutomationService.executions>[1]));
  } catch (error) { return automationError(error); }
}
