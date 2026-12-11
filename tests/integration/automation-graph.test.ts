import { describe, expect, it } from 'vitest';
import { AutomationGraphSchema, type AutomationGraph, type AutomationNode } from '@/models/automation';
import { nextNodeId, triggerOf, validateGraph } from '@/lib/automation/graph';

const p = { x: 0, y: 0 };
const trigger: AutomationNode = { id: 't', type: 'lead.created', position: p, config: {} };
const cond: AutomationNode = {
  id: 'c', type: 'condition', position: p,
  config: { combinator: 'and', rules: [{ field: 'score', operator: 'gte', value: 50 }] },
};
const notify: AutomationNode = { id: 'n', type: 'notify', position: p, config: { recipient: 'owner', title: 'Hot lead' } };
const task: AutomationNode = { id: 'k', type: 'create_task', position: p, config: { title: 'Call {{FirstName}}', dueInDays: 1, assignee: 'owner' } };

function graph(nodes: AutomationNode[], edges: AutomationGraph['edges']): AutomationGraph {
  return { nodes, edges };
}
const good = () => graph([trigger, cond, notify, task], [
  { id: 'e1', source: 't', target: 'c' },
  { id: 'e2', source: 'c', target: 'n', branch: 'yes' },
  { id: 'e3', source: 'c', target: 'k', branch: 'no' },
]);
const messages = (g: AutomationGraph) => validateGraph(g).errors.map((e) => e.message);

describe('automation graph validation', () => {
  it('accepts trigger→condition(yes:notify,no:create_task)', () => {
    expect(validateGraph(good())).toEqual({ valid: true, errors: [] });
    expect(AutomationGraphSchema.safeParse(good()).success).toBe(true);
  });

  it('rejects zero or two triggers', () => {
    expect(messages(graph([notify], []))).toContain('Exactly one trigger is required');
    const second = { ...trigger, id: 't2' };
    expect(messages(graph([trigger, second], []))).toContain('Exactly one trigger is required');
  });

  it('rejects a cycle', () => {
    const g = good();
    g.edges.push({ id: 'loop', source: 'n', target: 'c' });
    const result = validateGraph(g);
    expect(result.valid).toBe(false);
    const loop = result.errors.find((e) => e.message === 'Workflow contains a loop');
    expect(loop?.nodeId).toBeTruthy();
  });

  it('rejects an unreachable node', () => {
    const orphan: AutomationNode = { id: 'orphan', type: 'stop', position: p, config: {} };
    const g = good();
    g.nodes.push(orphan);
    expect(validateGraph(g).errors).toContainEqual(expect.objectContaining({ nodeId: 'orphan' }));
  });

  it('rejects a condition missing its no branch', () => {
    const g = good();
    g.edges = g.edges.filter((e) => e.branch !== 'no');
    g.nodes = g.nodes.filter((n) => n.id !== 'k');
    expect(messages(g)).toContain('Condition needs both Yes and No paths');
  });

  it('rejects two outgoing edges from an action', () => {
    const extra: AutomationNode = { id: 's', type: 'stop', position: p, config: {} };
    const g = graph([trigger, notify, task, extra], [
      { id: 'a', source: 't', target: 'n' },
      { id: 'b', source: 'n', target: 'k' },
      { id: 'c', source: 'n', target: 's' },
    ]);
    expect(validateGraph(g).errors).toContainEqual(expect.objectContaining({ nodeId: 'n', message: 'This step can only lead to one next step' }));
  });

  it('rejects 51 nodes', () => {
    const nodes: AutomationNode[] = [trigger];
    const edges: AutomationGraph['edges'] = [];
    for (let i = 0; i < 50; i++) {
      nodes.push({ id: `d${i}`, type: 'delay', position: p, config: { amount: 1, unit: 'hours' } });
      edges.push({ id: `e${i}`, source: i === 0 ? 't' : `d${i - 1}`, target: `d${i}` });
    }
    expect(messages(graph(nodes, edges))).toContain('A workflow can have at most 50 steps');
  });

  it('rejects an invalid delay config through the schema', () => {
    const bad = graph([trigger, { id: 'd', type: 'delay', position: p, config: { amount: 0, unit: 'weeks' } } as never], []);
    expect(AutomationGraphSchema.safeParse(bad).success).toBe(false);
  });

  it('nextNodeId follows the yes/no branch', () => {
    const g = good();
    expect(nextNodeId(g, 't')).toBe('c');
    expect(nextNodeId(g, 'c', 'yes')).toBe('n');
    expect(nextNodeId(g, 'c', 'no')).toBe('k');
    expect(nextNodeId(g, 'n')).toBeNull();
    expect(triggerOf(g)?.id).toBe('t');
  });
  it('flags incomplete step settings that block activation but not saving', () => {
    const hook: AutomationNode = { id: 'w', type: 'webhook', position: p, config: { endpointId: '' } };
    const assign: AutomationNode = { id: 'a', type: 'assign_lead', position: p, config: { mode: 'user' } };
    const g = graph([trigger, hook, assign], [{ id: '1', source: 't', target: 'w' }, { id: '2', source: 'w', target: 'a' }]);
    expect(AutomationGraphSchema.safeParse(g).success).toBe(true);
    expect(validateGraph(g).errors).toEqual(expect.arrayContaining([
      { nodeId: 'w', message: 'Choose a webhook endpoint' },
      { nodeId: 'a', message: 'Choose a team member' },
    ]));
  });
});
