import { AutomationService } from '@/services/automation.service';
import { automationError, automationTenant, readJson } from '@/lib/automation/http';
import { BadRequestError } from '@/lib/http/errors';
import { jsonOk } from '@/lib/http/response';
import { validateBody } from '@/lib/http/validate';
import { RuleActionSchema } from '@/models/automation';

export const dynamic = 'force-dynamic';

/** Lifecycle: activate (publish) | pause | resume | duplicate | restore a version. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const tenant = await automationTenant();
    const body = validateBody(RuleActionSchema, await readJson(request));
    const revision = () => {
      if (!body.expectedRevision) throw new BadRequestError('expectedRevision is required for this action');
      return body.expectedRevision;
    };
    switch (body.action) {
      case 'activate': return jsonOk(await AutomationService.activate(tenant, params.id, revision()));
      case 'pause': return jsonOk(await AutomationService.pause(tenant, params.id, body.expectedRevision));
      case 'resume': return jsonOk(await AutomationService.resume(tenant, params.id, body.expectedRevision));
      case 'duplicate': return jsonOk(await AutomationService.duplicate(tenant, params.id), 201);
      case 'restore':
        if (!body.version) throw new BadRequestError('version is required to restore');
        return jsonOk(await AutomationService.restore(tenant, params.id, body.version, revision()));
    }
  } catch (error) { return automationError(error); }
}
