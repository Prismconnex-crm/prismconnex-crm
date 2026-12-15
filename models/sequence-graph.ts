import { z } from 'zod';
import { CONDITION_FIELDS, ENGAGEMENT_CONDITION_FIELDS, LEAD_STATUS_OPTIONS, conditionGroupSchema, type AutomationEdge } from '@/models/automation';
import { SequenceProviderSchema } from '@/models/sequence';

// ─── Step catalogue ──────────────────────────────────────────────────────────

export const SEQUENCE_START = 'sequence.start' as const;
export const SEQUENCE_ACTION_TYPES = [
  'send_email', 'manual_email_task', 'call_task', 'linkedin_task', 'meeting_task', 'internal_task', 'notify',
] as const;
export const SEQUENCE_NODE_TYPES = [SEQUENCE_START, 'condition', 'delay', ...SEQUENCE_ACTION_TYPES, 'stop'] as const;
/** Shown disabled in the palette; needs opt-in click tracking (not built). */
export const FUTURE_SEQUENCE_NODE_TYPES = ['clicked_link'] as const;
export const TASK_NODE_TYPES = ['manual_email_task', 'call_task', 'linkedin_task', 'meeting_task', 'internal_task'] as const;
export type SequenceNodeType = (typeof SEQUENCE_NODE_TYPES)[number];
export type SequenceActionType = (typeof SEQUENCE_ACTION_TYPES)[number];
export type TaskNodeType = (typeof TASK_NODE_TYPES)[number];

export const SEQUENCE_CONDITION_FIELDS = [...CONDITION_FIELDS, ...ENGAGEMENT_CONDITION_FIELDS] as const;
const SequenceConditionSchema = conditionGroupSchema(SEQUENCE_CONDITION_FIELDS);

const text = (max: number) => z.string().trim().max(max);
const fallbacks = z.record(z.string().max(40), z.string().max(200)).optional();
// Drafts may leave text blank; activation (validateSequenceGraph) requires it.
const TaskConfigSchema = z.object({
  title: text(200),
  note: text(300).optional(),
  dueInDays: z.number().int().min(0).max(30),
  assignee: z.enum(['owner', 'user']),
  userId: z.string().min(1).max(200).optional(),
  waitForCompletion: z.boolean().optional(),
  fallbacks,
}).strict();

const subject = text(500).regex(/^[^\r\n\x00]*$/, 'Subject must be a single line');
/**
 * A wait is a duration, or (event sequences) a point relative to the event's
 * start date: offsetDays -14 is two weeks before, 2 is two days after, sent
 * from `hour` in the sequence's timezone. Event-relative waits read the event
 * date at run time, so a moved event moves every pending wait with it.
 */
const DelaySchema = z.union([
  z.object({ amount: z.number().int().min(1).max(365), unit: z.enum(['minutes', 'hours', 'days']) }).strict(),
  z.object({
    mode: z.literal('event'), offsetDays: z.number().int().min(-365).max(365), hour: z.number().int().min(0).max(23),
    amount: z.number().int().min(1).max(365).optional(), unit: z.enum(['minutes', 'hours', 'days']).optional(),
  }).strict(),
]);

export const SEQUENCE_NODE_CONFIG_SCHEMAS = {
  [SEQUENCE_START]: z.object({}).strict(),
  condition: SequenceConditionSchema,
  delay: DelaySchema,
  send_email: z.object({
    subject,
    /** Light markup: **bold**, *italic*, [text](https://…) and "- " bullets (lib/sequences/email-format.ts). */
    body: text(40000),
    fallbacks,
    /** Optional B variant; each recipient gets A or B by a stable hash, recorded in the step log. */
    variantB: z.object({ subject, body: text(40000) }).strict().optional(),
  }).strict(),
  manual_email_task: TaskConfigSchema,
  call_task: TaskConfigSchema,
  linkedin_task: TaskConfigSchema,
  meeting_task: TaskConfigSchema,
  internal_task: TaskConfigSchema,
  notify: z.object({
    message: text(300),
    recipient: z.enum(['owner', 'user']),
    userId: z.string().min(1).max(200).optional(),
    fallbacks,
  }).strict(),
  stop: z.object({}).strict(),
} as const;

export type SequenceNodeConfig<T extends SequenceNodeType> = z.infer<(typeof SEQUENCE_NODE_CONFIG_SCHEMAS)[T]>;
export type SequenceNode = { [T in SequenceNodeType]: { id: string; type: T; position: { x: number; y: number }; config: SequenceNodeConfig<T> } }[SequenceNodeType];
export type SequenceGraph = { nodes: SequenceNode[]; edges: AutomationEdge[] };
export type TaskConfig = z.infer<typeof TaskConfigSchema>;

const Position = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const nodeSchemas = SEQUENCE_NODE_TYPES.map((type) =>
  z.object({ id: z.string().min(1).max(64), type: z.literal(type), position: Position, config: SEQUENCE_NODE_CONFIG_SCHEMAS[type] }).strict());
const EdgeSchema = z.object({
  id: z.string().min(1).max(64), source: z.string().min(1).max(64), target: z.string().min(1).max(64), branch: z.enum(['yes', 'no']).optional(),
}).strict();
export const SequenceGraphSchema = z.object({
  nodes: z.array(z.discriminatedUnion('type', nodeSchemas as never)).max(60),
  edges: z.array(EdgeSchema).max(120),
}).strict() as unknown as z.ZodType<SequenceGraph>;

export function isSequenceStart(type: string) {
  return type === SEQUENCE_START;
}

// ─── Settings ────────────────────────────────────────────────────────────────

export const ReenrollSchema = z.union([
  z.object({ mode: z.literal('never') }).strict(),
  z.object({ mode: z.literal('after_days'), days: z.number().int().min(1).max(365) }).strict(),
]);
export const SequenceGraphSettingsSchema = z.object({
  stopOnReply: z.boolean().default(true),
  stopOnStatuses: z.array(z.enum(LEAD_STATUS_OPTIONS as unknown as [string, ...string[]])).max(10).default(['CONVERTED', 'LOST']),
  reenroll: ReenrollSchema.default({ mode: 'never' }),
  /** Skip people already active in another sequence of this workspace. */
  exclusive: z.boolean().default(true),
  /** Stop when a meeting with the person appears on the workspace calendar after they enrolled. */
  stopOnMeeting: z.boolean().default(true),
  /** A detected hard bounce (NDR in the Gmail or Outlook mailbox) stops the person; 'suppress' also blocks the address workspace-wide. */
  bounce: z.enum(['stop', 'suppress']).default('suppress'),
  /** Out-of-office replies: 'stop' treats them as a reply (the safe default); 'continue' keeps following up. */
  autoReplies: z.enum(['stop', 'continue']).default('stop'),
  /** Adds a one-click unsubscribe link when the server is configured for it. */
  unsubscribeLink: z.boolean().default(true),
  notifyOnReply: z.boolean().default(true),
  notifyOnReview: z.boolean().default(true),
});
export type SequenceGraphSettings = z.infer<typeof SequenceGraphSettingsSchema>;

const timezone = z.string().max(100).refine((value) => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
}, 'Choose a valid timezone');

export const GraphSequenceDraftSchema = z.object({
  mode: z.literal('graph'),
  name: z.string().trim().min(1).max(120),
  provider: SequenceProviderSchema,
  eventName: z.string().trim().max(200).default(''),
  timezone,
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(1).max(24),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  dailyLimit: z.number().int().min(1).max(500),
  /** Minimum minutes between two emails from this sequence (spreads sends out). */
  minGapMinutes: z.number().int().min(0).max(240).default(0),
  senderName: z.string().trim().max(100).regex(/^[^\r\n\x00"<>]*$/, 'Sender name cannot contain quotes or angle brackets').default(''),
  replyTo: z.union([z.literal(''), z.string().trim().email().max(254)]).default(''),
  meetingLink: z.union([z.literal(''), z.string().trim().url().max(500).refine((v) => /^https:\/\//i.test(v), 'Use an https:// link')]).default(''),
  /** Event sequences: the Find Shows event and the exact start date its waits count from. */
  event: z.object({
    slug: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(200),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD event date'),
  }).strict().nullable().default(null),
  graph: SequenceGraphSchema,
  settings: SequenceGraphSettingsSchema.default(SequenceGraphSettingsSchema.parse({})),
  recipients: z.array(z.object({ kind: z.enum(['lead', 'contact']), id: z.string().min(1).max(200) })).max(500).default([]),
  expectedRevision: z.number().int().min(0).optional(),
  /** "Confirm settings" in the builder: records that the owner reviewed these sending settings (onboarding step 5). */
  confirmSettings: z.boolean().optional(),
}).refine((value) => value.endHour > value.startHour, 'Sending hours must end after they start');
export type GraphSequenceDraft = z.infer<typeof GraphSequenceDraftSchema>;

/** Stored in Sequence.config for graph sequences (draft graph + live version pointer). */
/**
 * Getting-started evidence, kept in Sequence.config (no extra table). Written only by the
 * server when the real thing happened: the owner confirmed valid settings, the provider
 * accepted a test email, or the owner opened Activity after a step had really run.
 */
export type SequenceOnboardingState = {
  /** The owner chose this sequence to track in the guide (latest choice wins). */
  selectedAt?: string;
  /** Fingerprint of the sending settings that were confirmed; a later change asks for a new review. */
  settingsReviewed?: { at: string; fingerprint: string };
  /** The mailbox provider accepted a test email (acceptance, not confirmed delivery). */
  testAccepted?: { at: string; to: string };
  activityReviewedAt?: string;
};

export type GraphSequenceConfig = Omit<GraphSequenceDraft, 'expectedRevision' | 'recipients' | 'confirmSettings'> & {
  onboarding?: SequenceOnboardingState;
  ownerId: string;
  revision: number;
  publishedVersion?: number;
  senderEmail?: string;
  connectionId?: string;
  launchedAt?: string;
  recipients?: GraphSequenceDraft['recipients'];
  /** Why the system paused it (e.g. the mailbox disconnected); cleared on resume. */
  pauseReason?: string;
  /** Status before archiving, restored by unarchive. */
  archivedFrom?: string;
};

export const SequenceVersionActionSchema = z.object({
  action: z.enum(['activate', 'publish', 'pause', 'resume', 'duplicate', 'restore', 'archive', 'unarchive']),
  expectedRevision: z.number().int().min(0).optional(),
  version: z.number().int().min(1).optional(),
});
export const RecipientActionSchema = z.object({
  action: z.enum(['retry', 'skip', 'stop']),
  recipientId: z.string().min(1).max(200),
});
export const BulkRecipientActionSchema = z.object({
  action: z.enum(['pause', 'resume', 'stop']),
  recipientIds: z.array(z.string().min(1).max(200)).min(1).max(500),
});
export const RecipientQuerySchema = z.object({
  q: z.string().trim().max(200).default(''),
  status: z.enum(['all', 'active', 'paused', 'review', 'completed', 'replied', 'stopped']).default('all'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(50),
});
export const EnrollSchema = z.object({
  recipients: z.array(z.object({ kind: z.enum(['lead', 'contact']), id: z.string().min(1).max(200) })).min(1).max(500),
});

const Ref = z.object({ kind: z.enum(['lead', 'contact']), id: z.string().min(1).max(200) });
/**
 * Optional unsaved draft graph from the builder: previews and test sends are
 * side-effect free towards prospects, so they may render what is on screen
 * instead of the last saved draft. Validated like a saved graph.
 */
const DraftGraph = SequenceGraphSchema.optional();
export const PreviewSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('email'), nodeId: z.string().min(1).max(64), recipient: Ref.optional(), graph: DraftGraph }),
  z.object({
    mode: z.literal('path'), recipient: Ref.optional(), graph: DraftGraph,
    assume: z.object({
      replied: z.boolean().optional(), bounced: z.boolean().optional(), meetingBooked: z.boolean().optional(), autoReplied: z.boolean().optional(),
      lastTask: z.enum(['completed', 'overdue']).optional(),
    }).optional(),
  }),
]);
export const TestSendSchema = z.object({ nodeId: z.string().min(1).max(64), recipient: Ref.optional(), variant: z.enum(['A', 'B']).default('A'), graph: DraftGraph });
const csvCell = (max: number) => z.string().trim().max(max).optional();
export const ProspectImportSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('csv'), expectedRevision: z.number().int().min(0).optional(),
    rows: z.array(z.object({
      email: z.string().trim().max(320), firstName: csvCell(80), lastName: csvCell(80), fullName: csvCell(160),
      companyName: csvCell(160), jobTitle: csvCell(160), country: csvCell(80),
    })).min(1).max(500),
  }),
  z.object({ source: z.literal('event'), expectedRevision: z.number().int().min(0).optional(), eventSlug: z.string().trim().min(1).max(200), contactIds: z.array(z.string().min(1).max(200)).min(1).max(500) }),
  z.object({ source: z.literal('company'), expectedRevision: z.number().int().min(0).optional(), contactIds: z.array(z.string().min(1).max(200)).min(1).max(500) }),
]);

// ─── DTOs ────────────────────────────────────────────────────────────────────

export type SequenceVersionDTO = { version: number; publishedAt: string; publishedById: string | null; graph: SequenceGraph };
export type StepLogDTO = {
  id: string; recipientId: string; enrollment: number; nodeId: string; nodeType: string;
  status: string; message: string | null; attempts: number; createdAt: string; updatedAt: string;
};
