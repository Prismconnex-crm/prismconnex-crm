import { resolveTenant } from "@/lib/auth/tenant";
import { UnauthorizedError } from "@/lib/http/errors";
import { jsonError, jsonOk } from "@/lib/http/response";
import { validateBody } from "@/lib/http/validate";
import { OutlookReplySchema } from "@/models/outlook-integration";
import { OutlookIntegrationService } from "@/services/outlook-integration.service";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";
import { calendarApiError } from "@/lib/integrations/calendar/route-helpers";
import { isCalendarProvider } from "@/lib/integrations/calendar/providers";
export const dynamic = "force-dynamic";
export async function POST(req: Request, { params }: { params: { messageId: string } }) { try { const tenant = await resolveTenant(); if (!tenant) throw new UnauthorizedError(); const provider = new URL(req.url).searchParams.get("provider") ?? "outlook"; if (!isCalendarProvider(provider) || provider === "google") throw new Error("Unsupported Outlook provider"); const input = validateBody(OutlookReplySchema, await req.json().catch(() => null)); await OutlookIntegrationService.replyToMessage(tenant, provider, params.messageId, input); return jsonOk({ sent: true }); } catch (error) { return jsonError(error instanceof CalendarIntegrationError ? calendarApiError(error) : error); } }
