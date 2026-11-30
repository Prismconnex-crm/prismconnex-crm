import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";
import { calendarApiError } from "@/lib/integrations/calendar/route-helpers";
import { isCalendarProvider } from "@/lib/integrations/calendar/providers";
import { OutlookIntegrationService } from "@/services/outlook-integration.service";
export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: { messageId: string } }) { try { const tenant = await resolveTenant(); if (!tenant) throw new UnauthorizedError(); const provider = new URL(req.url).searchParams.get("provider") ?? "outlook"; if (!isCalendarProvider(provider) || provider === "google") throw new Error("Unsupported Outlook provider"); return jsonOk(await OutlookIntegrationService.getMessage(tenant, provider, params.messageId)); } catch (error) { return jsonError(error instanceof CalendarIntegrationError ? calendarApiError(error) : error); } }
