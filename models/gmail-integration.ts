export type GmailConnection = { accountEmail: string | null; status: string; lastError: string | null; connectedAt: string; lastCheckedAt: string | null };
export type GmailStatus = { configured: boolean; missingEnv: string[]; connection: GmailConnection | null; storageError: string | null; mailboxReady?: boolean; redirectUri?: string };

import { z } from "zod";
const header = z.string().max(998).refine(value => !/[\r\n\x00]/.test(value), "Headers cannot contain line breaks");
export const GmailSendSchema = z.object({
    to: z.array(z.string().email().max(254).regex(/^[^\r\n\x00]+$/)).min(1).max(20),
    subject: header.min(1), body: z.string().trim().min(1).max(50000),
});
export const GmailReplySchema = z.object({ body: z.string().trim().min(1).max(50000) });
export const GmailListSchema = z.object({ folder: z.enum(["inbox", "sent"]).default("inbox"), search: z.string().max(500).optional(), pageToken: z.string().max(2048).optional() });
export const GmailIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
export type GmailSendInput = z.infer<typeof GmailSendSchema>;
export type GmailReplyInput = z.infer<typeof GmailReplySchema>;
export type GmailListInput = z.infer<typeof GmailListSchema>;
export type GmailMessageSummary = { id: string; threadId: string; from: string; to: string; subject: string; date: string; snippet: string; unread: boolean };
export type GmailMessage = GmailMessageSummary & { text: string; html: string; replyTo: string; messageId: string; references: string };
export type GmailMessagePage = { messages: GmailMessageSummary[]; nextPageToken: string | null };
