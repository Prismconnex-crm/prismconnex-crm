import { CalendarIntegrationError } from "@/lib/integrations/calendar/oauth";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import addressparser from "nodemailer/lib/addressparser";
import { GmailIdSchema, GmailListSchema, GmailReplySchema, GmailSendSchema, type GmailListInput, type GmailMessage, type GmailMessagePage, type GmailMessageSummary, type GmailReplyInput, type GmailSendInput } from "@/models/gmail-integration";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
type Part = { mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: string; attachmentId?: string }; parts?: Part[] };
type ProviderMessage = { id: string; threadId: string; internalDate?: string; snippet?: string; labelIds?: string[]; payload?: Part };

async function request<T>(token: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`${BASE}${path}`, { method: body === undefined ? "GET" : "POST",
            headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }), cache: "no-store", signal: AbortSignal.timeout(20_000) });
    } catch { throw new CalendarIntegrationError("provider_api_failed"); }
    if (!response.ok) {
        const details = await response.json().catch(() => null);
        const rateLimited = response.status === 429 || (response.status === 403 && details?.error?.errors?.some((e: { reason?: string }) => ["rateLimitExceeded", "userRateLimitExceeded"].includes(e.reason || "")));
        const retry = Number(response.headers.get("retry-after"));
        throw new CalendarIntegrationError(rateLimited ? "rate_limited" : response.status === 401 ? "token_expired" : response.status === 403 ? "permission_denied" : response.status === 404 ? "not_found" : response.status === 400 ? "invalid_request" : "provider_api_failed", undefined,
            rateLimited ? Math.min(3600, Math.max(1, Number.isFinite(retry) ? retry : 60)) : undefined);
    }
    try { return await response.json() as T; } catch { throw new CalendarIntegrationError("provider_api_failed"); }
}
function header(message: ProviderMessage, name: string) { return message.payload?.headers?.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || ""; }
function decodeHeader(value: string) {
    return value.replace(/(\?=)[ \t\r\n]+(?==\?)/g, "$1").replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (word, charset: string, encoding: string, data: string) => {
        try {
            const bytes = encoding.toLowerCase() === "b" ? Buffer.from(data, "base64") : Buffer.from(data.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1");
            return new TextDecoder(charset).decode(bytes);
        } catch { return word; }
    });
}
function summary(message: ProviderMessage): GmailMessageSummary {
    if (!message.id || !message.threadId) throw new CalendarIntegrationError("provider_api_failed");
    const time = new Date(Number(message.internalDate));
    return { id: message.id, threadId: message.threadId, from: decodeHeader(header(message, "From")), to: decodeHeader(header(message, "To")), subject: decodeHeader(header(message, "Subject")),
        date: Number.isFinite(time.getTime()) ? time.toISOString() : header(message, "Date"), snippet: message.snippet || "", unread: message.labelIds?.includes("UNREAD") ?? false };
}
async function bodies(token: string, id: string, part?: Part, depth = 0): Promise<{ text: string; html: string }> {
    if (!part || depth > 20 || part.filename) return { text: "", html: "" };
    if (part.mimeType === "text/plain" || part.mimeType === "text/html") {
        let data = part.body?.data;
        if (!data && part.body?.attachmentId) {
            const attachment = await request<{ data?: string }>(token, `/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(part.body.attachmentId)}`);
            data = attachment.data;
        }
        const contentType = part.headers?.find(h => h.name.toLowerCase() === "content-type")?.value || "";
        const charset = contentType.match(/charset=["']?([^\s;"']+)/i)?.[1] || "utf-8";
        let decoded = "";
        if (data) { try { decoded = new TextDecoder(charset).decode(Buffer.from(data, "base64url")); } catch { decoded = Buffer.from(data, "base64url").toString("utf8"); } }
        return { text: part.mimeType === "text/plain" ? decoded : "", html: part.mimeType === "text/html" ? decoded : "" };
    }
    const result = { text: "", html: "" };
    for (const child of part.parts || []) { const value = await bodies(token, id, child, depth + 1); result.text += value.text; result.html += value.html; }
    return result;
}
export async function getMessage(token: string, id: string): Promise<GmailMessage> {
    GmailIdSchema.parse(id);
    const message = await request<ProviderMessage>(token, `/messages/${encodeURIComponent(id)}?format=full`);
    const replyTo = addressparser(header(message, "Reply-To") || header(message, "From"), { flatten: true }).map(value => value.address).join(", ");
    return { ...summary(message), ...await bodies(token, id, message.payload), replyTo, messageId: header(message, "Message-ID"), references: header(message, "References") };
}
export async function getMessageSummary(token: string, id: string): Promise<GmailMessageSummary> {
    GmailIdSchema.parse(id);
    return summary(await request<ProviderMessage>(token, `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`));
}
export async function listMessages(token: string, input: GmailListInput): Promise<GmailMessagePage> {
    const params = GmailListSchema.parse(input);
    const query = new URLSearchParams({ maxResults: "20", labelIds: params.folder === "sent" ? "SENT" : "INBOX" });
    if (params.search) query.set("q", params.search);
    if (params.pageToken) query.set("pageToken", params.pageToken);
    const page = await request<{ messages?: { id: string }[]; nextPageToken?: string }>(token, `/messages?${query}`);
    const messages: GmailMessageSummary[] = [];
    // Limit concurrent metadata calls; never fetch every message body for a list.
    const ids = (page.messages || []).slice(0, 20);
    for (let offset = 0; offset < ids.length; offset += 5) {
        const batch = await Promise.all(ids.slice(offset, offset + 5).map(async ({ id }) => {
            GmailIdSchema.parse(id);
            try { return summary(await request<ProviderMessage>(token, `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`)); }
            catch (error) { if (error instanceof CalendarIntegrationError && error.code === "not_found") return null; throw error; }
        }));
        messages.push(...batch.filter((value): value is GmailMessageSummary => value !== null));
    }
    return { messages, nextPageToken: page.nextPageToken || null };
}
/** Conservative stop-on-response check; archived incoming mail counts too. */
export async function hasIncomingSince(token: string, email: string, since: Date): Promise<boolean> {
    z.string().email().regex(/^[^\s"\\]+$/).parse(email);
    const query = new URLSearchParams({ maxResults: "1", q: `from:${email} after:${Math.floor(since.getTime() / 1000)} -in:sent`, includeSpamTrash: "true" });
    const page = await request<{ messages?: { id: string }[]; resultSizeEstimate?: number }>(token, `/messages?${query}`);
    if (!Array.isArray(page.messages) && page.resultSizeEstimate !== 0) throw new CalendarIntegrationError("provider_api_failed");
    return Boolean(page.messages?.length);
}
const AUTO_HEADERS = ["Subject", "Auto-Submitted", "X-Autoreply", "X-Autorespond", "Precedence"];
/** Up to five recent messages from `email` with the headers needed to tell a human reply from an auto-reply. */
export async function incomingSince(token: string, email: string, since: Date): Promise<{ subject: string; headers: Record<string, string> }[]> {
    z.string().email().regex(/^[^\s"\\]+$/).parse(email);
    const query = new URLSearchParams({ maxResults: "5", q: `from:${email} after:${Math.floor(since.getTime() / 1000)} -in:sent`, includeSpamTrash: "true" });
    const page = await request<{ messages?: { id: string }[]; resultSizeEstimate?: number }>(token, `/messages?${query}`);
    if (!Array.isArray(page.messages) && page.resultSizeEstimate !== 0) throw new CalendarIntegrationError("provider_api_failed");
    const out: { subject: string; headers: Record<string, string> }[] = [];
    for (const { id } of page.messages ?? []) {
        GmailIdSchema.parse(id);
        const meta = new URLSearchParams({ format: "metadata" });
        for (const name of AUTO_HEADERS) meta.append("metadataHeaders", name);
        const message = await request<ProviderMessage>(token, `/messages/${encodeURIComponent(id)}?${meta}`);
        const headers = Object.fromEntries((message.payload?.headers ?? []).map(h => [h.name, h.value]));
        out.push({ subject: decodeHeader(header(message, "Subject")), headers });
    }
    return out;
}
/**
 * A non-delivery report for `email` since `since`. Bounces come from the
 * mail system (mailer-daemon/postmaster) and quote the failed address.
 */
export async function bouncedSince(token: string, email: string, since: Date): Promise<boolean> {
    z.string().email().regex(/^[^\s"\\]+$/).parse(email);
    const query = new URLSearchParams({ maxResults: "1", q: `from:(mailer-daemon OR postmaster) "${email}" after:${Math.floor(since.getTime() / 1000)}`, includeSpamTrash: "true" });
    const page = await request<{ messages?: { id: string }[]; resultSizeEstimate?: number }>(token, `/messages?${query}`);
    if (!Array.isArray(page.messages) && page.resultSizeEstimate !== 0) throw new CalendarIntegrationError("provider_api_failed");
    return Boolean(page.messages?.length);
}
function cleanHeader(value: string) {
    if (/[\r\n\x00]/.test(value) || value.length > 998) throw new CalendarIntegrationError("invalid_request");
    return value;
}
function encodedSubject(value: string) {
    const chars = Array.from(cleanHeader(value));
    const words: string[] = [];
    for (let i = 0; i < chars.length; i += 10) words.push(`=?UTF-8?B?${Buffer.from(chars.slice(i, i + 10).join("")).toString("base64")}?=`);
    return words.join("\r\n ");
}
async function send(token: string, input: GmailSendInput, sender: string, reply?: { threadId: string; messageId: string; references: string }) {
    const from = z.string().email().parse(cleanHeader(sender));
    const headers = [`From: ${from}`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${randomUUID()}@${from.split("@")[1]}>`, `To: ${input.to.map(cleanHeader).join(",\r\n ")}`, `Subject: ${encodedSubject(input.subject)}`, "MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64"];
    if (reply) headers.push(`In-Reply-To: ${cleanHeader(reply.messageId)}`, `References: ${cleanHeader(reply.references)}`);
    const body = Buffer.from(input.body.replace(/\r?\n/g, "\r\n")).toString("base64").match(/.{1,76}/g)?.join("\r\n") || "";
    const raw = Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}\r\n`).toString("base64url");
    // No retry here: an ambiguous network error might have already sent the message.
    const result = await request<{ id: string; threadId: string }>(token, "/messages/send", { raw, ...(reply ? { threadId: reply.threadId } : {}) });
    if (!result.id) throw new CalendarIntegrationError("provider_api_failed");
    return { id: result.id, threadId: result.threadId };
}
export type GmailRichSendInput = { to: string; subject: string; text: string; html: string; fromName?: string; replyTo?: string; listUnsubscribe?: string };
function wrap76(value: string) { return Buffer.from(value.replace(/\r?\n/g, "\r\n")).toString("base64").match(/.{1,76}/g)?.join("\r\n") || ""; }
/** multipart/alternative (text + HTML) for sequence emails; never retried here, for the same reason as send(). */
export async function sendRichMessage(token: string, input: GmailRichSendInput, sender: string) {
    const from = z.string().email().parse(cleanHeader(sender));
    const to = z.string().email().max(254).regex(/^[^\r\n\x00,;<>]+$/).parse(input.to);
    const name = input.fromName ? cleanHeader(input.fromName).replace(/["\\<>]/g, "").trim() : "";
    const boundary = `pcx_${randomUUID().replace(/-/g, "")}`;
    const headers = [
        `From: ${name ? `=?UTF-8?B?${Buffer.from(name).toString("base64")}?= <${from}>` : from}`,
        `Date: ${new Date().toUTCString()}`, `Message-ID: <${randomUUID()}@${from.split("@")[1]}>`, `To: ${to}`, `Subject: ${encodedSubject(input.subject)}`, "MIME-Version: 1.0",
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ];
    if (input.replyTo) headers.push(`Reply-To: ${z.string().email().max(254).regex(/^[^\r\n\x00,;<>]+$/).parse(input.replyTo)}`);
    if (input.listUnsubscribe) {
        const url = cleanHeader(input.listUnsubscribe);
        if (!/^https:\/\/[^\s<>]+$/.test(url)) throw new CalendarIntegrationError("invalid_request");
        headers.push(`List-Unsubscribe: <${url}>`, "List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    }
    const part = (type: string, body: string) => [`--${boundary}`, `Content-Type: ${type}; charset="UTF-8"`, "Content-Transfer-Encoding: base64", "", wrap76(body)].join("\r\n");
    const mime = `${headers.join("\r\n")}\r\n\r\n${part("text/plain", input.text)}\r\n${part("text/html", input.html)}\r\n--${boundary}--\r\n`;
    const result = await request<{ id: string; threadId: string }>(token, "/messages/send", { raw: Buffer.from(mime).toString("base64url") });
    if (!result.id) throw new CalendarIntegrationError("provider_api_failed");
    return { id: result.id, threadId: result.threadId };
}
export function sendMessage(token: string, input: GmailSendInput, sender: string) { return Promise.resolve().then(() => send(token, GmailSendSchema.parse(input), sender)); }
export async function replyMessage(token: string, id: string, input: GmailReplyInput, sender: string) {
    const { body } = GmailReplySchema.parse(input);
    const original = await getMessage(token, id);
    const to = addressparser(cleanHeader(original.replyTo), { flatten: true }).map(value => value.address);
    const subject = /^re:/i.test(original.subject) ? original.subject : `Re: ${original.subject}`;
    const messageId = cleanHeader(original.messageId);
    if (!/^<[^<>\s]+>$/.test(messageId)) throw new CalendarIntegrationError("invalid_request");
    // Keep the most recent references within the RFC header limit.
    const refs = original.references.match(/<[^<>\s]+>/g) || [];
    let references = messageId;
    for (const ref of refs.reverse()) { if (`${ref} ${references}`.length > 900) break; references = `${ref} ${references}`; }
    return send(token, GmailSendSchema.parse({ to, subject, body }), sender, { threadId: original.threadId, messageId, references });
}
