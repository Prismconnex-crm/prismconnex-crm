import { resolveTenant } from '@/lib/auth/tenant';
import { ApiError, UnauthorizedError } from '@/lib/http/errors';
import { jsonError, jsonOk } from '@/lib/http/response';
import { automationSchemaMissing } from './graph';

export async function automationTenant() {
  const tenant = await resolveTenant();
  if (!tenant) throw new UnauthorizedError();
  return tenant;
}
export function automationError(error: unknown) {
  if (automationSchemaMissing(error)) return jsonError(new ApiError('Automation needs its database update before rules can be saved. Ask your administrator to apply the Automation migration.', 503, { setupRequired: true }));
  return jsonError(error);
}
/** Private, uncached JSON for tenant-scoped reads. */
export function automationRead<T>(data: T) {
  return jsonOk(data, 200, { 'Cache-Control': 'private, no-store' });
}
export async function readJson(request: Request) {
  return request.json().catch(() => null);
}
