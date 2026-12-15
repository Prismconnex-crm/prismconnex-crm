import type { OutlookMessageDTO, OutlookMessagePageDTO, OutlookMessageSummaryDTO, OutlookReplyInput, OutlookSendInput } from "@/models/outlook-integration";
import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";

const BASE = "https://graph.microsoft.com/v1.0";
const SAFE_NEXT = /^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/mailFolders\/[^?#]+\/messages(?:\?.*)?$/i;
function safeNextLink(nextLink: string) {
  let url: URL;
  try { url = new URL(nextLink); } catch { throw new CalendarIntegrationError("invalid_request", "invalid Graph continuation URL"); }
  if (url.origin !== "https://graph.microsoft.com" || !SAFE_NEXT.test(url.toString())) throw new CalendarIntegrationError("invalid_request", "unsafe Graph continuation URL");
  return url.toString();
}
async function call<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try { res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers }, cache: "no-store", signal: init.signal ?? AbortSignal.timeout(20_000) }); }
  catch (cause) { throw new CalendarIntegrationError("provider_api_failed", `Graph unreachable: ${String(cause)}`); }
  if (res.ok) return (res.status === 204 ? undefined : await res.json().catch(() => ({}))) as T;
  const text = await res.text().catch(() => "");
  console.error("[outlook] Graph request failed", { status: res.status, path: new URL(url).pathname, body: text.slice(0, 300) });
  if (res.status === 401) throw new CalendarIntegrationError("token_expired", "401 from Graph");
  // Exchange sometimes reports throttling (e.g. ErrorExceededMessageLimit / MailboxConcurrency) as 403;
  // that is temporary and must not read as a lost mailbox permission.
  if (res.status === 403 && /throttl|rate limit|ExceededMessageLimit|MailboxConcurrency|ApplicationThrottled/i.test(text)) throw new CalendarIntegrationError("rate_limited", "Microsoft Graph throttled the request");
  if (res.status === 403) throw new CalendarIntegrationError("permission_denied", "403 from Graph");
  if (res.status === 404) throw new CalendarIntegrationError("not_found", "message not found");
  if (res.status === 429) {
    const header = res.headers.get("Retry-After");
    const retryAfter = header && /^\d+$/.test(header) ? Number(header) : header ? Math.max(1, Math.ceil((Date.parse(header) - Date.now()) / 1000)) : undefined;
    throw new CalendarIntegrationError("rate_limited", "Microsoft Graph throttled the request", retryAfter);
  }
  throw new CalendarIntegrationError("provider_api_failed", `Graph status ${res.status}`);
}
type GraphMessage = { id: string; subject?: string; receivedDateTime?: string; bodyPreview?: string; from?: { emailAddress?: { name?: string; address?: string } }; body?: { content?: string; contentType?: string } };
function summary(m: GraphMessage): OutlookMessageSummaryDTO { return { id: m.id, senderName: m.from?.emailAddress?.name ?? null, senderAddress: m.from?.emailAddress?.address ?? null, subject: m.subject || "(No subject)", receivedAt: m.receivedDateTime ?? null, preview: m.bodyPreview ?? "" }; }
export async function listMessages(token: string, params: { folder: "inbox" | "sent"; search?: string; nextLink?: string }): Promise<OutlookMessagePageDTO> {
  const folder = params.folder === "sent" ? "sentitems" : "inbox";
  const url = params.nextLink ? safeNextLink(params.nextLink) : (() => {
    const u = new URL(`${BASE}/me/mailFolders/${folder}/messages`);
    u.searchParams.set("$top", "25"); u.searchParams.set("$orderby", "receivedDateTime desc"); u.searchParams.set("$select", "id,from,subject,receivedDateTime,bodyPreview");
    if (params.search?.trim()) u.searchParams.set("$search", `"${params.search.trim().replaceAll("\"", "").replaceAll("\\", "")}"`);
    return u.toString();
  })();
  const json = await call<{ value?: GraphMessage[]; "@odata.nextLink"?: string }>(token, url, { headers: { ConsistencyLevel: "eventual" } });
  return { messages: (json.value ?? []).map(summary), nextLink: json["@odata.nextLink"] ? safeNextLink(json["@odata.nextLink"]!) : null };
}
export async function getMessage(token: string, id: string): Promise<OutlookMessageDTO> {
  const u = new URL(`${BASE}/me/messages/${encodeURIComponent(id)}`); u.searchParams.set("$select", "id,from,subject,receivedDateTime,bodyPreview,body");
  const message = await call<GraphMessage>(token, u.toString(), { headers: { Prefer: 'outlook.body-content-type="html"' } });
  return { ...summary(message), body: message.body?.content ?? "", bodyType: message.body?.contentType?.toLowerCase() === "html" ? "html" : "text" };
}
export async function getMessageSummary(token: string, id: string): Promise<OutlookMessageSummaryDTO> {
  const url = new URL(`${BASE}/me/messages/${encodeURIComponent(id)}`);
  url.searchParams.set('$select', 'id,from,subject,receivedDateTime');
  return summary(await call<GraphMessage>(token, url.toString()));
}
export async function hasIncomingSince(token: string, email: string, since: Date): Promise<boolean> {
  const url = new URL(`${BASE}/me/messages`);
  url.searchParams.set("$filter", `receivedDateTime ge ${since.toISOString()} and from/emailAddress/address eq '${email.replaceAll("'", "''")}'`);
  url.searchParams.set("$select", "id"); url.searchParams.set("$top", "1");
  const result = await call<{ value: { id: string }[] }>(token, url.toString());
  if (!Array.isArray(result.value)) throw new CalendarIntegrationError("provider_api_failed");
  return result.value.length > 0;
}
/** Up to five recent messages from `email`. Graph lists omit RFC headers, so auto-replies are told apart by subject. */
export async function incomingSince(token: string, email: string, since: Date): Promise<{ subject: string; headers: Record<string, string> }[]> {
  const url = new URL(`${BASE}/me/messages`);
  url.searchParams.set("$filter", `receivedDateTime ge ${since.toISOString()} and from/emailAddress/address eq '${email.replaceAll("'", "''")}'`);
  url.searchParams.set("$select", "id,subject"); url.searchParams.set("$top", "5");
  const result = await call<{ value: { id: string; subject?: string }[] }>(token, url.toString());
  if (!Array.isArray(result.value)) throw new CalendarIntegrationError("provider_api_failed");
  return result.value.map((m) => ({ subject: m.subject ?? "", headers: {} }));
}
/**
 * Non-delivery report subjects Exchange Online / Outlook.com and common remote
 * MTAs use (Exchange localises the prefix to the mailbox language).
 */
export const NDR_SUBJECT = /^\s*(undeliverable|undelivered mail|delivery has failed|delivery status notification \(failure\)|mail delivery failed|returned mail|failure notice|message not delivered|unzustellbar|non remis|no se puede entregar|non recapitabile|onbestelbaar|não é possível entregar|olevererbart|kan ikke leveres)(?![a-z])/i;

type NdrCandidate = { subject?: string; receivedDateTime?: string; from?: { emailAddress?: { address?: string } } };
/** Pure: a search hit is a bounce of `email` only if it is an NDR received after `since` that the person did not send. */
export function isBounceReport(message: NdrCandidate, email: string, since: Date): boolean {
  const received = message.receivedDateTime ? Date.parse(message.receivedDateTime) : NaN;
  if (!Number.isFinite(received) || received < since.getTime()) return false;
  if ((message.from?.emailAddress?.address ?? "").toLowerCase() === email.toLowerCase()) return false;
  return NDR_SUBJECT.test(message.subject ?? "");
}

/**
 * Whether a non-delivery report for `email` reached the mailbox since `since`.
 * Graph cannot combine $search with $filter on messages, so this searches the
 * address (from/subject/body, newest first) and checks each hit in code. Search
 * is eventually consistent: a bounce can take a few minutes to become findable.
 */
export async function bouncedSince(token: string, email: string, since: Date): Promise<boolean> {
  if (!/^[^\s"\\@]+@[^\s"\\@]+\.[^\s"\\@]+$/.test(email)) throw new CalendarIntegrationError("invalid_request", "invalid address");
  const url = new URL(`${BASE}/me/messages`);
  url.searchParams.set("$search", `"${email}"`);
  url.searchParams.set("$select", "id,subject,from,receivedDateTime"); url.searchParams.set("$top", "25");
  const result = await call<{ value?: NdrCandidate[] }>(token, url.toString());
  if (!Array.isArray(result.value)) throw new CalendarIntegrationError("provider_api_failed");
  return result.value.some((m) => isBounceReport(m, email, since));
}
export type OutlookRichSendInput ={ to: string; subject: string; html: string; replyTo?: string };
export async function sendRichMessage(token: string, input: OutlookRichSendInput): Promise<void> {
  await call(token, `${BASE}/me/sendMail`, { method: "POST", body: JSON.stringify({ message: {
    subject: input.subject, body: { contentType: "html", content: input.html }, toRecipients: recipients([input.to]),
    ...(input.replyTo ? { replyTo: recipients([input.replyTo]) } : {}),
  }, saveToSentItems: true }) });
}
function recipients(values: string[]) { return values.map((address) => ({ emailAddress: { address } })); }
export async function sendMessage(token: string, input: OutlookSendInput): Promise<void> {
  await call(token, `${BASE}/me/sendMail`, { method: "POST", body: JSON.stringify({ message: { subject: input.subject, body: { contentType: input.bodyType, content: input.body }, toRecipients: recipients(input.to), ccRecipients: recipients(input.cc ?? []) }, saveToSentItems: true }) });
}
export async function replyToMessage(token: string, id: string, input: OutlookReplyInput): Promise<void> {
  await call(token, `${BASE}/me/messages/${encodeURIComponent(id)}/${input.replyAll ? "replyAll" : "reply"}`, { method: "POST", body: JSON.stringify({ comment: input.body }) });
}
