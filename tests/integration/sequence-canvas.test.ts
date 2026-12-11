import { describe, expect, it } from 'vitest';
import {
  SEQUENCE_PALETTE, sequenceDefaultConfig, sequenceKindOf, sequenceSummary,
} from '@/lib/sequences/canvas';
import { canConnect } from '@/lib/automation/canvas';
import { validateSequenceGraph, SEQUENCE_TEMPLATE_GRAPH } from '@/lib/sequences/graph';
import { SEQUENCE_NODE_CONFIG_SCHEMAS, SEQUENCE_START, isSequenceStart } from '@/models/sequence-graph';

describe('sequence canvas catalogue', () => {
  it('every enabled palette step has a default config its schema accepts', () => {
    for (const entry of SEQUENCE_PALETTE.filter((e) => !e.disabled && e.type !== SEQUENCE_START && e.type !== 'stop')) {
      const schema = SEQUENCE_NODE_CONFIG_SCHEMAS[entry.type as keyof typeof SEQUENCE_NODE_CONFIG_SCHEMAS];
      expect(schema, entry.type).toBeDefined();
      expect(schema.safeParse(sequenceDefaultConfig(entry.type)).success, entry.type).toBe(true);
    }
  });

  it('keeps click tracking visible but disabled', () => {
    const clicked = SEQUENCE_PALETTE.find((e) => e.type === 'clicked_link');
    expect(clicked?.disabled).toMatch(/click tracking/i);
  });

  it('maps kinds and summaries', () => {
    expect(sequenceKindOf(SEQUENCE_START)).toBe('trigger');
    expect(sequenceKindOf('call_task')).toBe('action');
    expect(sequenceKindOf('condition')).toBe('condition');
    expect(sequenceSummary({ id: 'c', type: 'condition', position: { x: 0, y: 0 }, config: { combinator: 'and', rules: [{ field: 'replied', operator: 'eq', value: true }] } })).toBe('Has replied?');
    expect(sequenceSummary({ id: 'c', type: 'condition', position: { x: 0, y: 0 }, config: { combinator: 'and', rules: [{ field: 'lastTask', operator: 'eq', value: 'overdue' }] } })).toBe('Task went overdue?');
    expect(sequenceSummary({ id: 't', type: 'call_task', position: { x: 0, y: 0 }, config: { title: 'Call Ana', dueInDays: 2, assignee: 'owner', waitForCompletion: true } })).toBe('Call Ana · due 2d · waits');
  });

  it('refuses connections into the start step with the sequence wording', () => {
    const graph = SEQUENCE_TEMPLATE_GRAPH();
    expect(validateSequenceGraph(graph).valid).toBe(true);
    const into = canConnect(graph, { source: 'done', target: graph.nodes.find((n) => isSequenceStart(n.type))!.id }, isSequenceStart);
    expect(into.ok).toBe(false);
  });
});
