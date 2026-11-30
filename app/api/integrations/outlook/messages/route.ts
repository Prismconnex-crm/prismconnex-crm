import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateQuery } from "@/lib/http/validate";
import { OutlookListQuerySchema } from "@/models/outlook-integration";
import { OutlookIntegrationService } from "@/services/outlook-integration.service";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";
import { calendarApiError } from "@/lib/integrations/calendar/route-helpers";
import { isCalendarProvider } from "@/lib/integrations/calendar/providers";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) { try { const tenant = await resolveTenant(); if (!tenant) throw new UnauthorizedError(); const provider = req.nextUrl.searchParams.get("provider") ?? "outlook"; if (!isCalendarProvider(provider) || provider === "google") throw new Error("Unsupported Outlook provider"); const query = validateQuery(OutlookListQuerySchema, Object.fromEntries(req.nextUrl.searchParams)); return jsonOk(await OutlookIntegrationService.listMessages(tenant, provider, query)); } catch (error) { return jsonError(error instanceof CalendarIntegrationError ? calendarApiError(error) : error); } }
