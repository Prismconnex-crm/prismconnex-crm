import { AutomationService } from '@/services/automation.service';
import { automationError, automationRead, automationTenant } from '@/lib/automation/http';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try { return automationRead(await AutomationService.versions(await automationTenant(), params.id)); }
  catch (error) { return automationError(error); }
}
