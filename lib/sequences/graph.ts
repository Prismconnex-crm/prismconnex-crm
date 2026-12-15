import { validateGraph, type GraphError } from '@/lib/automation/graph';
import { SEQUENCE_PERSONALIZATION_VARIABLES } from '@/lib/automation/personalize';
import {
  SEQUENCE_ACTION_TYPES, SEQUENCE_START, TASK_NODE_TYPES, isSequenceStart,
  type SequenceGraph, type SequenceNode,
} from '@/models/sequence-graph';

export function startNodeOf(graph: SequenceGraph): SequenceNode | null {
  const starts = graph.nodes.filter((n) => isSequenceStart(n.type));
  return starts.length === 1 ? starts[0] : null;
}

export type SequenceValidationContext = {
  /** False when the sequence has no event date; event-relative waits then cannot run. Undefined skips the check. */
  hasEvent?: boolean;
};

const VARIABLE = /{{\s*([A-Za-z]+)\s*}}/g;
/** Placeholders that no recipient can ever fill (typos such as {{FristName}}). */
export function unknownVariables(text: string): string[] {
  const known = new Set<string>(SEQUENCE_PERSONALIZATION_VARIABLES);
  return Array.from(new Set(Array.from(text.matchAll(VARIABLE), (m) => m[1]).filter((v) => !known.has(v))));
}

/**
 * Bracketed writing prompts left in from a template or an AI draft, such as
 * "[your value in one line]". Markdown links ("[text](https://…)") are not
 * placeholders. Activation refuses them so a prompt is never mailed to people.
 */
const PLACEHOLDER = /\[(?:your|add|insert|replace|enter|todo)\b[^\]\n]{0,80}\](?!\()/gi;
export function templatePlaceholders(text: string): string[] {
  return Array.from(new Set(text.match(PLACEHOLDER) ?? []));
}

export function isEventDelay(config: unknown): config is { mode: 'event'; offsetDays: number; hour: number } {
  return (config as { mode?: string } | null)?.mode === 'event';
}

function completeness(graph: { nodes: { id: string; type: string; config: unknown }[] }, context: SequenceValidationContext): GraphError[] {
  const errors: GraphError[] = [];
  if (!graph.nodes.some((n) => (SEQUENCE_ACTION_TYPES as readonly string[]).includes(n.type) && n.type !== 'notify')) errors.push({ message: 'Add at least one email or task' });
  for (const node of graph.nodes) {
    const c = node.config as { subject?: string; body?: string; title?: string; assignee?: string; userId?: string; message?: string; recipient?: string; variantB?: { subject?: string; body?: string } };
    if (node.type === 'send_email') {
      if (!c.subject?.trim() || !c.body?.trim()) errors.push({ nodeId: node.id, message: 'Add a subject and message' });
      if (c.variantB && (!c.variantB.subject?.trim() || !c.variantB.body?.trim())) errors.push({ nodeId: node.id, message: 'Variant B needs a subject and message' });
      const unknown = unknownVariables(`${c.subject ?? ''} ${c.body ?? ''} ${c.variantB?.subject ?? ''} ${c.variantB?.body ?? ''}`);
      if (unknown.length) errors.push({ nodeId: node.id, message: `Unknown variable ${unknown.map((v) => `{{${v}}}`).join(', ')}` });
      const prompts = templatePlaceholders(`${c.subject ?? ''} ${c.body ?? ''} ${c.variantB?.subject ?? ''} ${c.variantB?.body ?? ''}`);
      if (prompts.length) errors.push({ nodeId: node.id, message: `Replace ${prompts.join(', ')} with your own words` });
    }
    if ((TASK_NODE_TYPES as readonly string[]).includes(node.type)) {
      if (!c.title?.trim()) errors.push({ nodeId: node.id, message: 'Add a task title' });
      if (c.assignee === 'user' && !c.userId) errors.push({ nodeId: node.id, message: 'Choose a team member' });
    }
    if (node.type === 'notify') {
      if (!c.message?.trim()) errors.push({ nodeId: node.id, message: 'Add the notification message' });
      if (c.recipient === 'user' && !c.userId) errors.push({ nodeId: node.id, message: 'Choose a team member' });
    }
    if (node.type === 'delay' && isEventDelay(node.config) && context.hasEvent === false)
      errors.push({ nodeId: node.id, message: 'Choose the event and its start date in Settings' });
  }
  return errors;
}

/** Structural rules shared with Automation plus what an active sequence needs. */
export function validateSequenceGraph(graph: SequenceGraph, context: SequenceValidationContext = {}) {
  return validateGraph(graph, { isStart: isSequenceStart, checks: (g) => completeness(g, context) });
}

const at = (x: number, y: number) => ({ x, y });
const LEGACY_VARIABLES: Record<string, string> = { firstName: 'FirstName', companyName: 'CompanyName', eventName: 'EventName' };
const renameVariables = (text: string) => text.replace(/{{\s*(firstName|companyName|eventName)\s*}}/g, (_m, key: string) => `{{${LEGACY_VARIABLES[key]}}}`);

export function BLANK_SEQUENCE_GRAPH(): SequenceGraph {
  return { nodes: [{ id: 'start', type: SEQUENCE_START, position: at(240, 40), config: {} }], edges: [] };
}

/** A linear sequence's steps as a straight graph: (wait) → email, repeated. */
export function linearToGraph(steps: { waitDays: number; subject: string; body: string }[]): SequenceGraph {
  const graph = BLANK_SEQUENCE_GRAPH();
  let previous = 'start';
  let y = 40;
  steps.forEach((step, index) => {
    if (step.waitDays > 0) {
      const id = `wait_${index + 1}`;
      y += 120;
      graph.nodes.push({ id, type: 'delay', position: at(240, y), config: { amount: step.waitDays, unit: 'days' } });
      graph.edges.push({ id: `e_${previous}_${id}`, source: previous, target: id });
      previous = id;
    }
    const id = `email_${index + 1}`;
    y += 120;
    graph.nodes.push({ id, type: 'send_email', position: at(240, y), config: { subject: renameVariables(step.subject), body: renameVariables(step.body) } });
    graph.edges.push({ id: `e_${previous}_${id}`, source: previous, target: id });
    previous = id;
  });
  return graph;
}

/** Email → wait → replied? → call task (waits) → done? → follow-up email, else alert the rep. */
export function SEQUENCE_TEMPLATE_GRAPH(): SequenceGraph {
  const task = (title: string) => ({ title, dueInDays: 2, assignee: 'owner' as const, waitForCompletion: true });
  return {
    nodes: [
      { id: 'start', type: SEQUENCE_START, position: at(260, 0), config: {} },
      { id: 'email_1', type: 'send_email', position: at(260, 110), config: { subject: 'Great meeting you at {{EventName}}', body: 'Hi {{FirstName}},\n\nThanks for stopping by. Would a short call next week help {{CompanyName}}?\n\n{{SalesRepName}}', fallbacks: { EventName: 'the show', FirstName: 'there' } } },
      { id: 'wait_1', type: 'delay', position: at(260, 220), config: { amount: 3, unit: 'days' } },
      { id: 'replied', type: 'condition', position: at(260, 330), config: { combinator: 'and', rules: [{ field: 'replied', operator: 'eq', value: true }] } },
      { id: 'done', type: 'stop', position: at(40, 450), config: {} },
      { id: 'call', type: 'call_task', position: at(480, 450), config: task('Call {{FullName}} at {{CompanyName}}') },
      { id: 'called', type: 'condition', position: at(480, 570), config: { combinator: 'and', rules: [{ field: 'lastTask', operator: 'eq', value: 'completed' }] } },
      { id: 'email_2', type: 'send_email', position: at(300, 690), config: { subject: 'Following up', body: 'Hi {{FirstName}},\n\nAs promised, here is the summary we discussed.\n\n{{SalesRepName}}', fallbacks: { FirstName: 'there' } } },
      { id: 'linkedin', type: 'linkedin_task', position: at(660, 690), config: { title: 'Connect with {{FullName}} on LinkedIn', dueInDays: 1, assignee: 'owner' } },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'email_1' },
      { id: 'e2', source: 'email_1', target: 'wait_1' },
      { id: 'e3', source: 'wait_1', target: 'replied' },
      { id: 'e4', source: 'replied', target: 'done', branch: 'yes' },
      { id: 'e5', source: 'replied', target: 'call', branch: 'no' },
      { id: 'e6', source: 'call', target: 'called' },
      { id: 'e7', source: 'called', target: 'email_2', branch: 'yes' },
      { id: 'e8', source: 'called', target: 'linkedin', branch: 'no' },
    ],
  };
}
