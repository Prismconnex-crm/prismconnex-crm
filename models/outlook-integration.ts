import { z } from "zod";

export type OutlookMessageSummaryDTO = {
  id: string; senderName: string | null; senderAddress: string | null; subject: string;
  receivedAt: string | null; preview: string;
};
export type OutlookMessageDTO = OutlookMessageSummaryDTO & { body: string; bodyType: "text" | "html" };
export type OutlookMessagePageDTO = { messages: OutlookMessageSummaryDTO[]; nextLink: string | null };
export const OutlookListQuerySchema = z.object({ folder: z.enum(["inbox", "sent"]).default("inbox"), search: z.string().trim().max(200).optional(), nextLink: z.string().url().optional() });
const email = z.string().trim().email().max(320);
export const OutlookSendSchema = z.object({ to: z.array(email).min(1).max(100), cc: z.array(email).max(100).optional(), subject: z.string().trim().min(1).max(998), body: z.string().min(1).max(50000), bodyType: z.enum(["text", "html"]).default("text") });
export const OutlookReplySchema = z.object({ body: z.string().min(1).max(50000), bodyType: z.enum(["text", "html"]).default("text"), replyAll: z.boolean().default(false) });
export type OutlookSendInput = z.infer<typeof OutlookSendSchema>;
export type OutlookReplyInput = z.infer<typeof OutlookReplySchema>;
