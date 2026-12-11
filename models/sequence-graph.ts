import { z } from 'zod';
import { CONDITION_FIELDS, ENGAGEMENT_CONDITION_FIELDS, LEAD_STATUS_OPTIONS, conditionGroupSchema, type AutomationEdge } from '@/models/automation';
import { SequenceProviderSchema } from '@/models/sequence';

// ─── Step catalogue ──────────────────────────────────────────────────────────

export const SEQUENCE_START = 'sequence.start' as const;
export const SEQUENCE_ACTION_TYPES = ['send_email', 'call_task', 'linkedin_task', 'internal_task'] as const;
export const SEQUENCE_NODE_TYPES = [SEQUENCE_START, 'condition', 'delay', ...SEQUENCE_ACTION_TYPES, 'stop'] as const;
/** Shown disabled in the palette; needs opt-in click tracking (not built). */
export const FUTURE_SEQUENCE_NODE_TYPES = ['clicked_link'] as const;
export const TASK_NODE_TYPES = ['call_task', 'linkedin_task', 'internal_task'] as const;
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

export const SEQUENCE_NODE_CONFIG_SCHEMAS = {
  [SEQUENCE_START]: z.object({}).strict(),
  condition: SequenceConditionSchema,
  delay: z.object({ amount: z.number().int().min(1).max(365), unit: z.enum(['minutes', 'hours', 'days']) }).strict(),
  send_email: z.object({
    subject: text(500).regex(/^[^\r\n\x00]*$/, 'Subject must be a single line'),
    body: text(40000),
    fallbacks,
  }).strict(),
  call_task: TaskConfigSchema,
  linkedin_task: TaskConfigSchema,
  internal_task: TaskConfigSchema,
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
  graph: SequenceGraphSchema,
  settings: SequenceGraphSettingsSchema.default(SequenceGraphSettingsSchema.parse({})),
  recipients: z.array(z.object({ kind: z.enum(['lead', 'contact']), id: z.string().min(1).max(200) })).max(500).default([]),
  expectedRevision: z.number().int().min(0).optional(),
}).refine((value) => value.endHour > value.startHour, 'Sending hours must end after they start');
export type GraphSequenceDraft = z.infer<typeof GraphSequenceDraftSchema>;

/** Stored in Sequence.config for graph sequences (draft graph + live version pointer). */
export type GraphSequenceConfig = Omit<GraphSequenceDraft, 'expectedRevision' | 'recipients'> & {
  ownerId: string;
  revision: number;
  publishedVersion?: number;
  senderEmail?: string;
  connectionId?: string;
  launchedAt?: string;
  recipients?: GraphSequenceDraft['recipients'];
};

export const SequenceVersionActionSchema = z.object({
  action: z.enum(['activate', 'publish', 'pause', 'resume', 'duplicate', 'restore']),
  expectedRevision: z.number().int().min(0).optional(),
  version: z.number().int().min(1).optional(),
});
export const RecipientActionSchema = z.object({
  action: z.enum(['retry', 'skip', 'stop']),
  recipientId: z.string().min(1).max(200),
});
export const EnrollSchema = z.object({
  recipients: z.array(z.object({ kind: z.enum(['lead', 'contact']), id: z.string().min(1).max(200) })).min(1).max(500),
});

// ─── DTOs ────────────────────────────────────────────────────────────────────

export type SequenceVersionDTO = { version: number; publishedAt: string; publishedById: string | null; graph: SequenceGraph };
export type StepLogDTO = {
  id: string; recipientId: string; enrollment: number; nodeId: string; nodeType: string;
  status: string; message: string | null; attempts: number; createdAt: string; updatedAt: string;
};
