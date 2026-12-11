import { resolveTenant } from '@/lib/auth/tenant';
import { ApiError, UnauthorizedError } from '@/lib/http/errors';
import { jsonError } from '@/lib/http/response';
import { automationSchemaMissing } from './rules';
export async function automationTenant() {
  const tenant = await resolveTenant();
  if (!tenant) throw new UnauthorizedError();
  return tenant;
}
export function automationError(error: unknown) {
  if (automationSchemaMissing(error)) return jsonError(new ApiError('Automation needs its database update before rules can be saved. Ask your administrator to apply the Automation migration.', 503, { setupRequired: true }));
  return jsonError(error);
}
