import { describe, expect, it } from 'vitest';
import { AutomationGraphSchema, FUTURE_ACTION_TYPES, FUTURE_TRIGGER_TYPES, RuleInputSchema, type AutomationGraph } from '@/models/automation';
import { validateGraph } from '@/lib/automation/graph';
import { PALETTE, TEMPLATES, canConnect, defaultConfig, fromFlow, toFlow } from '@/lib/automation/canvas';

const p = { x: 0, y: 0 };
const graph: AutomationGraph = {
  nodes: [
    { id: 't', type: 'lead.created', position: { x: 10, y: 20 }, config: {} },
    { id: 'c', type: 'condition', position: p, config: { combinator: 'and', rules: [] } },
    { id: 'a', type: 'notify', position: p, config: { recipient: 'owner', title: 'x' } },
    { id: 'b', type: 'stop', position: p, config: {} },
  ],
  edges: [
    { id: 'e1', source: 't', target: 'c' },
    { id: 'e2', source: 'c', target: 'a', branch: 'yes' },
    { id: 'e3', source: 'c', target: 'b', branch: 'no' },
  ],
};

describe('canvas mapping', () => {
  it('toFlow/fromFlow round-trip is lossless', () => {
    const flow = toFlow(graph);
    expect(flow.edges.find((e) => e.id === 'e2')?.sourceHandle).toBe('yes');
    expect(fromFlow(flow.nodes, flow.edges)).toEqual(graph);
  });
});

describe('canConnect', () => {
  const extra: AutomationGraph = { ...graph, nodes: [...graph.nodes, { id: 'd', type: 'delay', position: p, config: { amount: 1, unit: 'days' } }] };
  it('rejects self links, loops, edges into the trigger', () => {
    expect(canConnect(extra, { source: 'a', target: 'a' })).toMatchObject({ ok: false });
    expect(canConnect(extra, { source: 'a', target: 'c' })).toEqual({ ok: false, reason: 'Would create a loop' });
    expect(canConnect(extra, { source: 'd', target: 't' })).toMatchObject({ ok: false, reason: 'Nothing can connect into the trigger' });
  });
  it('rejects a second outgoing edge from a non-condition and a duplicate branch', () => {
    expect(canConnect(extra, { source: 't', target: 'd' })).toMatchObject({ ok: false, reason: 'This step already has a next step' });
    expect(canConnect(extra, { source: 'c', target: 'd', sourceHandle: 'yes' })).toMatchObject({ ok: false, reason: 'The Yes path is already connected' });
  });
  it('accepts a valid link', () => {
    expect(canConnect(extra, { source: 'a', target: 'd' })).toEqual({ ok: true });
  });
});

describe('palette and templates', () => {
  it('marks every future type disabled and every other default config valid', () => {
    for (const type of [...FUTURE_TRIGGER_TYPES, ...FUTURE_ACTION_TYPES]) {
      expect(PALETTE.find((e) => e.type === type)?.disabled).toBeTruthy();
    }
    for (const entry of PALETTE.filter((e) => !e.disabled)) {
      const node = { id: 'n', type: entry.type, position: p, config: defaultConfig(entry.type as never) };
      const g = { nodes: [node], edges: [] };
      expect(AutomationGraphSchema.safeParse(g).success, entry.type).toBe(true);
    }
  });

  it('every available template builds a valid, activatable rule', () => {
    const available = TEMPLATES.filter((t) => t.available);
    expect(available.map((t) => t.name)).toEqual(['New Lead Alert', 'Lead Scoring', 'Automatic Lead Assignment', 'Inactive Lead Re-engagement', 'Deal Creation Automation']);
    for (const template of available) {
      const rule = template.build();
      expect(RuleInputSchema.safeParse(rule).success, template.name).toBe(true);
      expect(validateGraph(rule.graph), template.name).toEqual({ valid: true, errors: [] });
    }
  });

  it('the unavailable templates are exactly the four that need later slices', () => {
    expect(TEMPLATES.filter((t) => !t.available).map((t) => t.name).sort()).toEqual(
      ['Event Outreach Automation', 'Meeting Follow-up', 'Post-event Follow-up', 'Prospect Reply Notification'],
    );
  });
});
