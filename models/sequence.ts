import { z } from 'zod';

export const SequenceProviderSchema = z.enum(['gmail', 'outlook', 'microsoft365']);
export type SequenceProvider = z.infer<typeof SequenceProviderSchema>;
export const SequenceDraftSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    provider: SequenceProviderSchema,
    eventName: z.string().trim().max(200).default(''),
    timezone: z
      .string()
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, 'Choose a valid timezone'),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    dailyLimit: z.number().int().min(1).max(500),
    steps: z
      .array(
        z.object({
          waitDays: z.number().int().min(0).max(90),
          subject: z
            .string()
            .trim()
            .min(1)
            .max(500)
            .regex(/^[^\r\n\x00]+$/, 'Subject must be a single line'),
          body: z.string().trim().min(1).max(40000),
        })
      )
      .min(1)
      .max(10),
    recipients: z
      .array(z.object({ kind: z.enum(['lead', 'contact']), id: z.string().min(1).max(200) }))
      .max(500),
  })
  .refine((value) => value.endHour > value.startHour, 'Sending hours must end after they start');
export type SequenceDraft = z.infer<typeof SequenceDraftSchema>;
export type RecipientSnapshot = {
  kind: 'lead' | 'contact';
  sourceId: string;
  email: string;
  firstName: string;
  companyName: string;
};
export type SequenceConfig = SequenceDraft & {
  ownerId: string;
  senderEmail?: string;
  connectionId?: string;
  launchedAt?: string;
};
export type SequenceRecord = {
  id: string;
  workspaceId: string;
  name: string;
  status: string;
  config: SequenceConfig;
  updatedAt: string;
};
export type SequenceRecipient = {
  id: string;
  sequenceId: string;
  workspaceId: string;
  data: RecipientSnapshot;
  status: string;
  stepIndex: number;
  nextAt: string;
  startedAt: string;
  updatedAt: string;
  note: string | null;
};
export type SequenceAttempt = {
  id: string;
  recipientId: string;
  stepIndex: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  note: string | null;
};
export type SequenceDetail = {
  sequence: SequenceRecord;
  recipients: SequenceRecipient[];
  activity: (SequenceAttempt & { email: string })[];
};
export type SenderOption = { provider: SequenceProvider; email: string; ready: boolean; connected?: boolean; readAccess?: boolean; sendAccess?: boolean; state?: 'connected' | 'not_connected' | 'expired' | 'error'; lastError?: string | null };
