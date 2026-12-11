import { isActionType, isTriggerType, type ActionType, type AutomationGraph, type AutomationNode, type EngineLead } from '@/models/automation';
import { evaluateConditions } from '@/lib/automation/conditions';
import { nextNodeId } from '@/lib/automation/graph';

/** `leadPatch` keeps later conditions in the same run in step with what an action changed. */
export type ActionResult = { status: 'succeeded' | 'skipped'; message: string; detail?: unknown; leadPatch?: Partial<EngineLead> };
export type ActionContext = { lead: EngineLead; executionId: string; simulate: boolean };
export type ActionHandler = (node: AutomationNode, ctx: ActionContext) => Promise<ActionResult>;
export type ActionHandlers = { [K in ActionType]?: ActionHandler };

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

export type StepRecord = {
  nodeId: string; nodeType: string;
  status: 'succeeded' | 'skipped' | 'failed' | 'uncertain' | 'branch' | 'waiting' | 'awaiting_approval';
  message: string; detail?: unknown;
};
export type RunOutcome = {
  status: 'succeeded' | 'waiting' | 'awaiting_approval' | 'failed' | 'stopped';
  cursor: string | null; resumeAt?: Date; retryable?: boolean; error?: string; steps: StepRecord[];
};
export type RunInput = {
  graph: AutomationGraph; startAt: string; lead: EngineLead;
  completed: ReadonlySet<string>; approved: ReadonlySet<string>;
  handlers: ActionHandlers; executionId: string; simulate: boolean; now: Date;
  /** Claims the step's log row; false means another worker already did it. */
  beforeAction?: (node: AutomationNode) => Promise<boolean>;
};

const UNIT_MS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;

function needsApproval(node: AutomationNode) {
  return Boolean((node.config as { requireApproval?: boolean }).requireApproval);
}

export async function runGraph(input: RunInput): Promise<RunOutcome> {
  const { graph, now, simulate } = input;
  let lead = input.lead;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const steps: StepRecord[] = [];
  let cursor: string | null = input.startAt;

  // Safety net on top of validation: never walk more steps than there are nodes.
  for (let guard = 0; cursor && guard <= graph.nodes.length; guard++) {
    const node = byId.get(cursor);
    if (!node) return { status: 'failed', cursor, retryable: false, error: 'Workflow step no longer exists', steps };

    if (isTriggerType(node.type)) { cursor = nextNodeId(graph, node.id); continue; }

    if (node.type === 'condition') {
      const passed = evaluateConditions(node.config, lead, now);
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'branch', message: passed ? 'Yes path' : 'No path', detail: { branch: passed ? 'yes' : 'no' } });
      cursor = nextNodeId(graph, node.id, passed ? 'yes' : 'no');
      continue;
    }

    if (node.type === 'delay') {
      const next = nextNodeId(graph, node.id);
      const resumeAt = new Date(now.getTime() + node.config.amount * UNIT_MS[node.config.unit]);
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'waiting', message: `Wait ${node.config.amount} ${node.config.unit}`, detail: { resumeAt: resumeAt.toISOString() } });
      if (simulate) { cursor = next; continue; }
      if (!next) return { status: 'succeeded', cursor: null, steps };
      return { status: 'waiting', cursor: next, resumeAt, steps };
    }

    if (node.type === 'stop') {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'succeeded', message: 'Stopped by workflow' });
      return { status: 'stopped', cursor: null, steps };
    }

    if (input.completed.has(node.id)) { cursor = nextNodeId(graph, node.id); continue; }

    if (needsApproval(node) && !input.approved.has(node.id) && !simulate) {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'awaiting_approval', message: 'Waiting for an administrator to approve this step' });
      return { status: 'awaiting_approval', cursor: node.id, steps };
    }

    const handler = isActionType(node.type) ? input.handlers[node.type] : undefined;
    if (!handler) {
      steps.push({ nodeId: node.id, nodeType: node.type, status: 'failed', message: 'This step type is not available yet' });
      return { status: 'failed', cursor: node.id, retryable: false, error: 'This step type is not available yet', steps };
    }

    if (!simulate && input.beforeAction && !(await input.beforeAction(node))) { cursor = nextNodeId(graph, node.id); continue; }

    try {
      const result = await handler(node, { lead, executionId: input.executionId, simulate });
      steps.push({ nodeId: node.id, nodeType: node.type, status: result.status, message: result.message, detail: result.detail });
      if (result.leadPatch) lead = { ...lead, ...result.leadPatch };
    } catch (error) {
      const known = error instanceof ActionError;
      const message = known ? error.message : 'Step failed unexpectedly';
      const uncertain = known && error.mayHaveRun;
      steps.push({ nodeId: node.id, nodeType: node.type, status: uncertain ? 'uncertain' : 'failed', message });
      return { status: 'failed', cursor: node.id, retryable: known && error.retryable && !uncertain, error: message, steps };
    }
    cursor = nextNodeId(graph, node.id);
  }
  if (cursor) return { status: 'failed', cursor, retryable: false, error: 'Workflow contains a loop', steps };
  return { status: 'succeeded', cursor: null, steps };
}
