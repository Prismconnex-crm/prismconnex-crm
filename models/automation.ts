import { z } from 'zod';
import { LEAD_SOURCES, LEAD_STATUSES } from '@/models/lead';

// ─── Node catalogue ──────────────────────────────────────────────────────────

export const TRIGGER_TYPES = [
  'lead.created', 'lead.assigned', 'lead.status_changed', 'lead.score_changed',
  'lead.follow_up_due', 'deal.created', 'schedule',
  // Emitted by Sequence Studio for lead recipients (services/sequence-events.ts).
  'sequence.replied', 'sequence.completed', 'sequence.meeting_booked',
] as const;
/** Shown disabled in the palette until the slice that produces these events ships. */
export const FUTURE_TRIGGER_TYPES = [
  'email.received', 'email.engaged',
  'event.approaching', 'meeting.booked', 'task.completed', 'contact.created', 'company.created',
] as const;
export const ACTION_TYPES = [
  'notify', 'internal_email', 'send_email', 'create_task', 'assign_lead', 'change_status',
  'update_lead', 'score_lead', 'create_deal', 'webhook', 'enroll_sequence', 'remove_from_sequence', 'stop',
] as const;
export const FUTURE_ACTION_TYPES = [] as const;
export const LOGIC_TYPES = ['condition', 'delay'] as const;

export type TriggerType = (typeof TRIGGER_TYPES)[number];
export type ActionType = (typeof ACTION_TYPES)[number];
export type NodeType = TriggerType | ActionType | (typeof LOGIC_TYPES)[number];

/** Actions that may need an administrator's approval before they run. */
export const SENSITIVE_ACTIONS = ['send_email', 'webhook', 'create_deal', 'assign_lead'] as const;
/** Sensitive actions whose approval toggle starts switched on. */
export const APPROVAL_BY_DEFAULT: readonly ActionType[] = ['send_email', 'webhook'];

export function isTriggerType(type: string): type is TriggerType {
  return (TRIGGER_TYPES as readonly string[]).includes(type);
}
export function isActionType(type: string): type is ActionType {
  return (ACTION_TYPES as readonly string[]).includes(type);
}

// ─── Conditions ──────────────────────────────────────────────────────────────

export const CONDITION_FIELDS = [
  'status', 'score', 'source', 'ownerId', 'jobTitle', 'companyName', 'country', 'daysSinceUpdate', 'hasEmail',
] as const;
export const CONDITION_OPERATORS = [
  'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'not_contains', 'is_empty', 'is_not_empty', 'in',
] as const;
/**
 * Engagement facts only Sequence Studio can know: reply detection, task
 * outcome, detected bounce (a non-delivery report in the Gmail or Outlook sending mailbox), out-of-office auto-reply and a meeting
 * with the person on the workspace calendar. Unknown provider data is never
 * reported as true.
 */
export const ENGAGEMENT_CONDITION_FIELDS = ['replied', 'lastTask', 'bounced', 'autoReplied', 'meetingBooked'] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number] | (typeof ENGAGEMENT_CONDITION_FIELDS)[number];
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

const ruleValue = z.union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(200)).max(50)]).optional();
function conditionRuleSchema(fields: readonly [ConditionField, ...ConditionField[]]) {
  return z.object({ field: z.enum(fields), operator: z.enum(CONDITION_OPERATORS), value: ruleValue }).strict();
}
export const ConditionRuleSchema = conditionRuleSchema(CONDITION_FIELDS);
export type ConditionRule = { field: ConditionField; operator: ConditionOperator; value?: string | number | boolean | string[] };
export type ConditionGroup = { combinator: 'and' | 'or'; rules: (ConditionRule | ConditionGroup)[] };

/** Groups may nest at most three levels deep; `fields` limits what a rule may test. */
export function conditionGroupSchema(fields: readonly [ConditionField, ...ConditionField[]], depth = 3): z.ZodType<ConditionGroup> {
  const rule = conditionRuleSchema(fields);
  const member = depth <= 1 ? rule : z.union([rule, z.lazy(() => conditionGroupSchema(fields, depth - 1))]);
  return z.object({ combinator: z.enum(['and', 'or']), rules: z.array(member).max(20) }).strict() as unknown as z.ZodType<ConditionGroup>;
}
export const ConditionGroupSchema = conditionGroupSchema(CONDITION_FIELDS);

// ─── Node configs ────────────────────────────────────────────────────────────

const text = (max: number) => z.string().trim().max(max);
const id = z.string().min(1).max(200);
const approval = { requireApproval: z.boolean().optional() };
const entry = { conditions: ConditionGroupSchema.optional() };
const provider = z.enum(['gmail', 'outlook', 'microsoft365']);
const fallbacks = z.record(z.string().max(40), z.string().max(200)).optional();

export const ScheduleSchema = z.object({
  frequency: z.enum(['daily', 'weekly']),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  timezone: z.string().max(100).refine((value) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  }, 'Choose a valid timezone'),
}).strict();
export type Schedule = z.infer<typeof ScheduleSchema>;

const ScoreRuleSchema = z.object({ conditions: ConditionGroupSchema, points: z.number().int().min(-100).max(100) }).strict();

export const NODE_CONFIG_SCHEMAS = {
  'lead.created': z.object(entry).strict(),
  'lead.assigned': z.object(entry).strict(),
  'lead.status_changed': z.object({ ...entry, from: z.enum(LEAD_STATUSES).optional(), to: z.enum(LEAD_STATUSES).optional() }).strict(),
  'lead.score_changed': z.object({ ...entry, threshold: z.number().int().min(0).max(100).optional() }).strict(),
  'lead.follow_up_due': z.object(entry).strict(),
  'deal.created': z.object(entry).strict(),
  schedule: z.object({ ...entry, schedule: ScheduleSchema }).strict(),
  'sequence.replied': z.object({ ...entry, sequenceId: z.string().max(200).optional() }).strict(),
  'sequence.completed': z.object({ ...entry, sequenceId: z.string().max(200).optional() }).strict(),
  'sequence.meeting_booked': z.object({ ...entry, sequenceId: z.string().max(200).optional() }).strict(),
  condition: ConditionGroupSchema,
  delay: z.object({ amount: z.number().int().min(1).max(365), unit: z.enum(['minutes', 'hours', 'days']) }).strict(),
  notify: z.object({ recipient: z.enum(['owner', 'user']), userId: id.optional(), title: text(180).min(1), message: text(500).optional(), ...approval }).strict(),
  internal_email: z.object({ provider, userId: id.optional(), recipient: z.enum(['owner', 'user']), subject: text(500).min(1), body: text(40000).min(1), fallbacks, ...approval }).strict(),
  send_email: z.object({ provider, subject: text(500).min(1), body: text(40000).min(1), fallbacks, ...approval }).strict(),
  create_task: z.object({ title: text(200).min(1), dueInDays: z.number().int().min(0).max(365), assignee: z.enum(['owner', 'user']), userId: id.optional(), fallbacks, ...approval }).strict(),
  assign_lead: z.object({ mode: z.enum(['user', 'round_robin']), userId: id.optional(), ...approval }).strict(),
  change_status: z.object({ status: z.enum(LEAD_STATUSES).exclude(['CONVERTED']), ...approval }).strict(),
  update_lead: z.object({
    fields: z.object({ jobTitle: text(160).optional(), companyName: text(160).optional(), phone: text(40).optional(), followUpInDays: z.number().int().min(0).max(365).optional() }).strict(),
    ...approval,
  }).strict(),
  score_lead: z.object({ base: z.number().int().min(0).max(100), rules: z.array(ScoreRuleSchema).max(20), ...approval }).strict(),
  create_deal: z.object({ dealName: text(160).min(1), amount: z.number().min(0).max(1e12), fallbacks, ...approval }).strict(),
  webhook: z.object({ endpointId: z.string().max(200), ...approval }).strict(),
  enroll_sequence: z.object({ sequenceId: z.string().max(200), ...approval }).strict(),
  remove_from_sequence: z.object({ sequenceId: z.string().max(200) }).strict(),
  stop: z.object({}).strict(),
} as const satisfies Record<NodeType, z.ZodType>;

export type NodeConfig<T extends NodeType> = z.infer<(typeof NODE_CONFIG_SCHEMAS)[T]>;

const Position = z.object({ x: z.number().finite(), y: z.number().finite() });
const nodeSchemas = (Object.keys(NODE_CONFIG_SCHEMAS) as NodeType[]).map((type) =>
  z.object({ id: z.string().min(1).max(64), type: z.literal(type), position: Position, config: NODE_CONFIG_SCHEMAS[type] }).strict()
);
export const AutomationNodeSchema = z.discriminatedUnion('type', nodeSchemas as never);
export type AutomationNode = { [T in NodeType]: { id: string; type: T; position: { x: number; y: number }; config: NodeConfig<T> } }[NodeType];
export type TriggerNode = Extract<AutomationNode, { type: TriggerType }>;

export const AutomationEdgeSchema = z.object({
  id: z.string().min(1).max(64), source: z.string().min(1).max(64), target: z.string().min(1).max(64),
  branch: z.enum(['yes', 'no']).optional(),
}).strict();
export type AutomationEdge = z.infer<typeof AutomationEdgeSchema>;

export const AutomationGraphSchema = z.object({
  nodes: z.array(AutomationNodeSchema).max(200),
  edges: z.array(AutomationEdgeSchema).max(400),
}).strict() as unknown as z.ZodType<AutomationGraph>;
export type AutomationGraph = { nodes: AutomationNode[]; edges: AutomationEdge[] };

// ─── Rules ───────────────────────────────────────────────────────────────────

export const ReentryPolicySchema = z.object({
  mode: z.enum(['once', 'cooldown', 'always']),
  cooldownDays: z.number().int().min(1).max(365).optional(),
}).strict().refine((v) => v.mode !== 'cooldown' || v.cooldownDays !== undefined, 'Choose how many days a lead must wait before re-entering');
export type ReentryPolicy = z.infer<typeof ReentryPolicySchema>;

export const RuleInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  graph: AutomationGraphSchema,
  reentry: ReentryPolicySchema,
}).strict();
export type RuleInput = z.infer<typeof RuleInputSchema>;
export const RuleUpdateSchema = RuleInputSchema.extend({ expectedRevision: z.number().int().positive() });
export type RuleUpdate = z.infer<typeof RuleUpdateSchema>;
export const RuleActionSchema = z.object({
  action: z.enum(['activate', 'pause', 'resume', 'duplicate', 'restore']),
  expectedRevision: z.number().int().positive().optional(),
  version: z.number().int().positive().optional(),
}).strict();
export const ExecutionActionSchema = z.object({
  action: z.enum(['approve', 'reject', 'retry']),
  nodeId: z.string().min(1).max(64).optional(),
}).strict();
export const TestRunSchema = z.object({ leadId: z.string().min(1).max(200) }).strict();

export type RuleStatus = 'draft' | 'active' | 'paused' | 'deleted';
export type ExecutionStatus = 'pending' | 'running' | 'waiting' | 'awaiting_approval' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';
export const EXECUTION_STATUSES: ExecutionStatus[] = ['pending', 'running', 'waiting', 'awaiting_approval', 'succeeded', 'failed', 'skipped', 'cancelled'];

/** Round-robin cursor and other engine bookkeeping kept beside the graph. */
export type RuleMeta = { rrCursor?: string };

export type AutomationRuleDTO = {
  id: string; workspaceId: string; name: string; description: string | null; status: RuleStatus;
  trigger: TriggerType; graph: AutomationGraph; reentry: ReentryPolicy; meta: RuleMeta;
  publishedVersion: number | null; publishedById: string | null; createdById: string | null;
  revision: number; createdAt: string; updatedAt: string;
};
export type AutomationRuleSummary = AutomationRuleDTO & { lastSuccessAt: string | null; nextRunAt: string | null };
export type AutomationVersionDTO = { ruleId: string; version: number; graph: AutomationGraph; createdById: string | null; createdAt: string };

export type AutomationExecutionDTO = {
  id: string; workspaceId: string; ruleId: string; ruleName?: string; version: number; eventKey: string; leadId: string;
  payload: { trigger: TriggerType; lead: EngineLead; previous?: AutomationEvent['previous'] };
  status: ExecutionStatus; cursor: string | null; resumeAt: string | null; attempts: number; retryable: boolean;
  depth: number; causedBy: AutomationEvent['causedBy'] | null; error: string | null; approvals?: unknown;
  leaseUntil: string | null; createdAt: string; updatedAt: string;
};
export type ExecutionLogDTO = {
  id: string; executionId: string; nodeId: string; nodeType: string; status: string;
  message: string | null; detail: unknown; createdAt: string; updatedAt: string;
};
export type AutomationStats = Record<ExecutionStatus, number> & { successRate: number | null };
export type AutomationOverviewDTO = {
  rules: AutomationRuleSummary[]; stats: AutomationStats; canManage: boolean; activeRules: number;
};

// ─── Engine data ─────────────────────────────────────────────────────────────

/** Current lead, read fresh before every condition and action. */
export type EngineLead = {
  id: string; workspaceId: string; fullName: string | null; email: string | null; phone: string | null;
  jobTitle: string | null; companyName: string | null; country: string | null;
  ownerId: string | null; ownerName: string | null; status: string; source: string; score: number;
  nextFollowUpAt: string | null; updatedAt: string;
  /** Event Graph values (EventName, EventDate, Location, Industry) — filled from slice 5. */
  extra?: Record<string, string>;
};

export type CausedBy = { executionId: string; ruleId: string; chain: string[]; depth: number };
export type AutomationEvent = {
  workspaceId: string; trigger: TriggerType; lead: EngineLead;
  previous?: { status?: string; score?: number; ownerId?: string | null };
  occurredAt: string; causedBy?: CausedBy; dealId?: string; occurrenceKey?: string;
  /** Sequence triggers: which sequence produced the event. */
  sequenceId?: string;
};

export const LEAD_SOURCE_OPTIONS = LEAD_SOURCES;
export const LEAD_STATUS_OPTIONS = LEAD_STATUSES;
