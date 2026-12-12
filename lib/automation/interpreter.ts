import { isTriggerType, type ActionType, type AutomationNode, type ConditionGroup, type EngineLead } from '@/models/automation';
import { evaluateConditions } from '@/lib/automation/conditions';
import { nextNodeId, type GraphLike, type GraphNodeLike } from '@/lib/automation/graph';

/** `leadPatch` keeps later conditions in the same run in step with what an action changed. */
export type ActionResult = { status: 'succeeded' | 'skipped'; message: string; detail?: unknown; leadPatch?: Partial<EngineLead> };
export type ActionContext = { lead: EngineLead; executionId: string; simulate: boolean };
export type ActionHandler = (node: AutomationNode, ctx: ActionContext) => Promise<ActionResult>;
/** Keyed by node type; Automation uses its action types, sequences their own step types. */
export type ActionHandlers = { [K in ActionType]?: ActionHandler } & { [type: string]: ActionHandler | undefined };

/** A failure whose message is safe to show; `retryable` decides backoff vs final failure. */
export class ActionError extends Error {
  /** `mayHaveRun`: the side effect may already have happened (e.g. an uncertain send); never re-run it. */
  public mayHaveRun: boolean;
  constructor(message: string, public retryable: boolean, options: { mayHaveRun?: boolean } = {}) {
    super(message);
    this.mayHaveRun = Boolean(options.mayHaveRun);
    this.name = 'ActionError';
  }
}

/** Ends the run cleanly (not a failure), e.g. the prospect replied. */
export class StopRun extends Error {
  constructor(message: string, public outcome = 'stopped') {
    super(message);
    this.name = 'StopRun';
  }
}

/** `before`: facts to merge into lead.extra, or defer at this node without spending an attempt. */
export type BeforeResult = { facts?: Record<string, string>; deferUntil?: Date; message?: string } | void | undefined;
/** `hold`: keep waiting at an already-run node (e.g. until a task is done), or continue with facts. */
export type HoldResult = { until?: Date; facts?: Record<string, string>; message?: string } | void | undefined;

export type StepRecord = {
  nodeId: string; nodeType: string;
  status: 'succeeded' | 'skipped' | 'failed' | 'uncertain' | 'branch' | 'waiting' | 'awaiting_approval';
  message: string; detail?: unknown;
};
export type RunOutcome = {
  status: 'succeeded' | 'waiting' | 'awaiting_approval' | 'failed' | 'stopped';
  cursor: string | null; resumeAt?: Date; retryable?: boolean; error?: string; stopReason?: string; steps: StepRecord[];
};
export type RunInput = {
  graph: GraphLike; startAt: string; lead: EngineLead;
  completed: ReadonlySet<string>; approved: ReadonlySet<string>;
  handlers: ActionHandlers; executionId: string; simulate: boolean; now: Date;
  /** Claims the step's log row; false means another worker already did it. */
  beforeAction?: (node: AutomationNode) => Promise<boolean>;
  /** Start node types; defaults to Automation triggers. */
  isStart?: (type: string) => boolean;
  before?: (node: GraphNodeLike, lead: EngineLead) => Promise<BeforeResult>;
  hold?: (node: GraphNodeLike, lead: EngineLead) => Promise<HoldResult>;
  /**
   * Resolves a delay that is not a plain duration (e.g. "14 days before the
   * event"). Returns when to continue; a time already past continues at once.
   */
  delayUntil?: (node: GraphNodeLike, now: Date) => Date | null;
};

const UNIT_MS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;

function needsApproval(node: AutomationNode) {
  return Boolean((node.config as { requireApproval?: boolean }).requireApproval);
}

export async function runGraph(input: RunInput): Promise<RunOutcome> {
  const { graph, now, simulate } = input;
  const isStart = input.isStart ?? isTriggerType;
  let lead = input.lead;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const steps: StepRecord[] = [];
  let cursor: string | null = input.startAt;
  const merge = (facts?: Record<string, string>) => { if (facts) lead = { ...lead, extra: { ...lead.extra, ...facts } }; };

  const fail = (node: GraphNodeLike, error: unknown): RunOutcome => {
    if (error instanceof StopRun) {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'succeeded', message: error.message });
      return { status: 'stopped', cursor: null, stopReason: error.outcome, error: error.message, steps };
    }
    const known = error instanceof ActionError;
    const message = known ? error.message : 'Step failed unexpectedly';
    const uncertain = known && error.mayHaveRun;
    steps.push({ nodeId: node.id, nodeType: node.type, status: uncertain ? 'uncertain' : 'failed', message });
    return { status: 'failed', cursor: node.id, retryable: known && error.retryable && !uncertain, error: message, steps };
  };
  /** Returns an outcome when the run must pause at `node`. */
  const before = async (node: GraphNodeLike): Promise<RunOutcome | null> => {
    if (!input.before || simulate) return null;
    const result = await input.before(node, lead);
    merge(result?.facts);
    if (result?.deferUntil) {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'waiting', message: result.message ?? 'Deferred', detail: { resumeAt: result.deferUntil.toISOString() } });
      return { status: 'waiting', cursor: node.id, resumeAt: result.deferUntil, steps };
    }
    return null;
  };
  const hold = async (node: GraphNodeLike): Promise<RunOutcome | null> => {
    if (!input.hold || simulate) return null;
    const result = await input.hold(node, lead);
    merge(result?.facts);
    if (result?.until) {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'waiting', message: result.message ?? 'Waiting', detail: { resumeAt: result.until.toISOString() } });
      return { status: 'waiting', cursor: node.id, resumeAt: result.until, steps };
    }
    return null;
  };

  // Safety net on top of validation: never walk more steps than there are nodes.
  for (let guard = 0; cursor && guard <= graph.nodes.length; guard++) {
    const node = byId.get(cursor);
    if (!node) return { status: 'failed', cursor, retryable: false, error: 'Workflow step no longer exists', steps };

    if (isStart(node.type)) { cursor = nextNodeId(graph, node.id); continue; }

    if (node.type === 'condition') {
      try { const paused = await before(node); if (paused) return paused; } catch (error) { return fail(node, error); }
      const passed = evaluateConditions(node.config as ConditionGroup, lead, now);
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'branch', message: passed ? 'Yes path' : 'No path', detail: { branch: passed ? 'yes' : 'no' } });
      cursor = nextNodeId(graph, node.id, passed ? 'yes' : 'no');
      continue;
    }

    if (node.type === 'delay') {
      const config = node.config as { amount: number; unit: keyof typeof UNIT_MS };
      const next = nextNodeId(graph, node.id);
      const custom = input.delayUntil?.(node, now) ?? null;
      if (custom && custom.getTime() <= now.getTime()) {
        steps.push({ nodeId: node.id, nodeType: node.type, status: 'skipped', message: 'That point has already passed; continuing' });
        cursor = next;
        continue;
      }
      const resumeAt = custom ?? new Date(now.getTime() + config.amount * UNIT_MS[config.unit]);
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'waiting', message: custom ? `Wait until ${resumeAt.toISOString()}` : `Wait ${config.amount} ${config.unit}`, detail: { resumeAt: resumeAt.toISOString() } });
      if (simulate) { cursor = next; continue; }
      if (!next) return { status: 'succeeded', cursor: null, steps };
      return { status: 'waiting', cursor: next, resumeAt, steps };
    }

    if (node.type === 'stop') {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'succeeded', message: 'Stopped by workflow' });
      return { status: 'stopped', cursor: null, steps };
    }

    if (input.completed.has(node.id)) {
      try { const paused = await hold(node); if (paused) return paused; } catch (error) { return fail(node, error); }
      cursor = nextNodeId(graph, node.id);
      continue;
    }

    if (needsApproval(node as AutomationNode) && !input.approved.has(node.id) && !simulate) {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'awaiting_approval', message: 'Waiting for an administrator to approve this step' });
      return { status: 'awaiting_approval', cursor: node.id, steps };
    }

    const handler = input.handlers[node.type];
    if (!handler) {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'failed', message: 'This step type is not available yet' });
      return { status: 'failed', cursor: node.id, retryable: false, error: 'This step type is not available yet', steps };
    }

    try {
      const paused = await before(node);
      if (paused) return paused;
      if (!simulate && input.beforeAction && !(await input.beforeAction(node as AutomationNode))) { cursor = nextNodeId(graph, node.id); continue; }
      const result = await handler(node as AutomationNode, { lead, executionId: input.executionId, simulate });
      steps.push({ nodeId: node.id, nodeType: node.type, status: result.status, message: result.message, detail: result.detail });
      if (result.leadPatch) lead = { ...lead, ...result.leadPatch };
      const waiting = await hold(node);
      if (waiting) return waiting;
    } catch (error) {
      return fail(node, error);
    }
    cursor = nextNodeId(graph, node.id);
  }
  if (cursor) return { status: 'failed', cursor, retryable: false, error: 'Workflow contains a loop', steps };
  return { status: 'succeeded', cursor: null, steps };
}
