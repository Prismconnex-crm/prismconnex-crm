import { isTriggerType, type AutomationEdge, type AutomationGraph, type TriggerNode } from '@/models/automation';

/** Any graph the engine can walk: Automation rules and graph sequences. */
export type GraphNodeLike = { id: string; type: string; position: { x: number; y: number }; config: unknown };
export type GraphLike = { nodes: GraphNodeLike[]; edges: AutomationEdge[] };
export type ValidateOptions = { isStart?: (type: string) => boolean; checks?: (graph: GraphLike) => GraphError[] };

export const MAX_NODES = 50;
export type GraphError = { nodeId?: string; message: string };

export function triggerOf(graph: AutomationGraph): TriggerNode | null {
  const triggers = graph.nodes.filter((n) => isTriggerType(n.type));
  return triggers.length === 1 ? (triggers[0] as TriggerNode) : null;
}

export function outgoing(graph: GraphLike, nodeId: string) {
  return graph.edges.filter((e) => e.source === nodeId);
}

/** Next node from `nodeId`; a condition must pass the branch it took. */
export function nextNodeId(graph: GraphLike, nodeId: string, branch?: 'yes' | 'no'): string | null {
  const edges = outgoing(graph, nodeId);
  const edge = branch ? edges.find((e) => e.branch === branch) : edges.find((e) => !e.branch) ?? edges[0];
  return edge?.target ?? null;
}

/**
 * Structural checks shared by the canvas (inline hints), saving (drafts may be
 * invalid) and activation (must be valid). Config shape is checked by Zod.
 */
export function validateGraph(graph: GraphLike, options: ValidateOptions = {}): { valid: boolean; errors: GraphError[] } {
  const isStart = options.isStart ?? isTriggerType;
  const errors: GraphError[] = [];
  const byId = new Map<string, GraphNodeLike>();
  for (const node of graph.nodes) {
    if (byId.has(node.id)) errors.push({ nodeId: node.id, message: 'Two steps share the same id' });
    byId.set(node.id, node);
  }
  if (graph.nodes.length > MAX_NODES) errors.push({ message: `A workflow can have at most ${MAX_NODES} steps` });
  const triggers = graph.nodes.filter((n) => isStart(n.type));
  if (triggers.length !== 1) errors.push({ message: 'Exactly one trigger is required' });

  for (const edge of graph.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) errors.push({ message: 'A connection points to a missing step' });
    if (edge.source === edge.target) errors.push({ nodeId: edge.source, message: 'A step cannot connect to itself' });
    const target = byId.get(edge.target);
    if (target && isStart(target.type)) errors.push({ nodeId: target.id, message: 'Nothing can connect into the trigger' });
  }

  for (const node of graph.nodes) {
    const out = outgoing(graph, node.id);
    if (node.type === 'condition') {
      const yes = out.filter((e) => e.branch === 'yes').length;
      const no = out.filter((e) => e.branch === 'no').length;
      if (yes !== 1 || no !== 1 || out.length !== 2) errors.push({ nodeId: node.id, message: 'Condition needs both Yes and No paths' });
    } else {
      if (out.length > 1) errors.push({ nodeId: node.id, message: 'This step can only lead to one next step' });
      if (out.some((e) => e.branch)) errors.push({ nodeId: node.id, message: 'Only conditions have Yes and No paths' });
      if (node.type === 'stop' && out.length) errors.push({ nodeId: node.id, message: 'Stop must be the last step' });
    }
  }

  errors.push(...(options.checks ?? automationChecks)(graph));

  // Cycle detection (white/grey/black DFS) from every node, so loops in
  // unreachable islands are reported too.
  const colour = new Map<string, 0 | 1 | 2>();
  let loopAt: string | null = null;
  const visit = (id: string) => {
    if (loopAt) return;
    colour.set(id, 1);
    for (const e of outgoing(graph, id)) {
      if (!byId.has(e.target)) continue;
      const c = colour.get(e.target) ?? 0;
      if (c === 1) { loopAt = e.target; return; }
      if (c === 0) visit(e.target);
      if (loopAt) return;
    }
    colour.set(id, 2);
  };
  for (const node of graph.nodes) if (!colour.get(node.id)) visit(node.id);
  if (loopAt) errors.push({ nodeId: loopAt, message: 'Workflow contains a loop' });

  if (triggers.length === 1) {
    const seen = new Set<string>([triggers[0].id]);
    const queue = [triggers[0].id];
    while (queue.length) {
      for (const e of outgoing(graph, queue.shift()!)) if (!seen.has(e.target)) { seen.add(e.target); queue.push(e.target); }
    }
    for (const node of graph.nodes) if (!seen.has(node.id)) errors.push({ nodeId: node.id, message: 'This step is not connected to the trigger' });
    if (outgoing(graph, triggers[0].id).length === 0 && graph.nodes.length === 1) errors.push({ nodeId: triggers[0].id, message: 'Add at least one step after the trigger' });
  }
  return { valid: errors.length === 0, errors };
}

/** Settings a draft may leave blank but an active rule needs. */
function automationChecks(graph: GraphLike): GraphError[] {
  const errors: GraphError[] = [];
  for (const node of graph.nodes) {
    const c = node.config as { endpointId?: string; mode?: string; recipient?: string; assignee?: string; userId?: string; sequenceId?: string };
    if (node.type === 'webhook' && !c.endpointId) errors.push({ nodeId: node.id, message: 'Choose a webhook endpoint' });
    if ((node.type === 'enroll_sequence' || node.type === 'remove_from_sequence') && !c.sequenceId) errors.push({ nodeId: node.id, message: 'Choose a sequence' });
    const needsUser = (node.type === 'assign_lead' && c.mode === 'user')
      || ((node.type === 'notify' || node.type === 'internal_email') && c.recipient === 'user')
      || (node.type === 'create_task' && c.assignee === 'user');
    if (needsUser && !c.userId) errors.push({ nodeId: node.id, message: 'Choose a team member' });
  }
  return errors;
}

export function automationSchemaMissing(error: unknown) {
  const e = error as { code?: string; meta?: { code?: string; message?: string } } | null;
  return e?.code === 'P2021' || e?.code === 'P2022' || (e?.code === 'P2010' && ['42P01', '42703'].includes(e.meta?.code || ''));
}
