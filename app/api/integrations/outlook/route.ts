import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { OutlookIntegrationService } from "@/services/outlook-integration.service";
import { isCalendarProvider } from "@/lib/integrations/calendar/providers";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try { const tenant = await resolveTenant(); if (!tenant) throw new UnauthorizedError(); return jsonOk(await OutlookIntegrationService.status(tenant)); }
  catch (error) { return jsonError(error); }
}
export async function DELETE(req: Request) {
  try { const tenant = await resolveTenant(); if (!tenant) throw new UnauthorizedError(); const provider = new URL(req.url).searchParams.get("provider") ?? "outlook"; if (!isCalendarProvider(provider) || provider === "google") throw new Error("Unsupported Outlook provider"); await OutlookIntegrationService.disconnect(tenant, provider); return jsonOk({ ok: true }); }
  catch (error) { return jsonError(error); }
}
