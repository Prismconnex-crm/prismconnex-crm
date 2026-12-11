import { describe, expect, it } from 'vitest';
import { engineLead } from './automation-fixtures';
import { evaluateConditions } from '@/lib/automation/conditions';
import { PERSONALIZATION_VARIABLES, renderTemplate } from '@/lib/automation/personalize';

const now = new Date('2026-12-11T12:00:00.000Z');

describe('evaluateConditions', () => {
  it('is true for an empty or missing group', () => {
    expect(evaluateConditions(undefined, engineLead(), now)).toBe(true);
    expect(evaluateConditions({ combinator: 'and', rules: [] }, engineLead(), now)).toBe(true);
  });

  it('and/or nesting', () => {
    const group = {
      combinator: 'and' as const,
      rules: [
        { field: 'score' as const, operator: 'gte' as const, value: 50 },
        { combinator: 'or' as const, rules: [
          { field: 'status' as const, operator: 'eq' as const, value: 'QUALIFIED' },
          { field: 'source' as const, operator: 'in' as const, value: ['EVENT', 'REFERRAL'] },
        ] },
      ],
    };
    expect(evaluateConditions(group, engineLead(), now)).toBe(true);
    expect(evaluateConditions(group, engineLead({ source: 'IMPORT' }), now)).toBe(false);
    expect(evaluateConditions(group, engineLead({ score: 10 }), now)).toBe(false);
  });

  it('daysSinceUpdate gte 14 is true for a lead updated 15 days ago', () => {
    const rule = { combinator: 'and' as const, rules: [{ field: 'daysSinceUpdate' as const, operator: 'gte' as const, value: 14 }] };
    expect(evaluateConditions(rule, engineLead(), now)).toBe(true);
    expect(evaluateConditions(rule, engineLead({ updatedAt: '2026-12-10T12:00:00.000Z' }), now)).toBe(false);
  });

  it('contains is case-insensitive and is_empty matches null', () => {
    expect(evaluateConditions({ combinator: 'and', rules: [{ field: 'jobTitle', operator: 'contains', value: 'PROCUREMENT' }] }, engineLead(), now)).toBe(true);
    expect(evaluateConditions({ combinator: 'and', rules: [{ field: 'country', operator: 'is_empty' }] }, engineLead({ country: null }), now)).toBe(true);
    expect(evaluateConditions({ combinator: 'and', rules: [{ field: 'hasEmail', operator: 'eq', value: true }] }, engineLead({ email: null }), now)).toBe(false);
  });
});

describe('renderTemplate', () => {
  it('fills first name from fullName', () => {
    expect(renderTemplate('Hi {{FirstName}}', engineLead(), {})).toEqual({ text: 'Hi Ana', missing: [] });
    expect(renderTemplate('{{ LastName }} at {{CompanyName}}, {{SalesRepName}}', engineLead(), {}).text).toBe('Ruiz at Acme GmbH, Sam Rep');
  });

  it('uses a fallback for a missing value', () => {
    expect(renderTemplate('In {{Industry}}', engineLead(), { Industry: 'your sector' })).toEqual({ text: 'In your sector', missing: [] });
  });

  it('reports a missing value with no fallback and leaves it unrendered', () => {
    expect(renderTemplate('See you at {{EventName}}', engineLead(), {})).toEqual({ text: 'See you at {{EventName}}', missing: ['EventName'] });
  });

  it('leaves unknown variables as-is and lists them', () => {
    expect(renderTemplate('{{Shoe}}', engineLead(), {}).missing).toEqual(['Shoe']);
    expect(PERSONALIZATION_VARIABLES).toContain('EventDate');
  });

  it('reads Event Graph values from lead.extra', () => {
    expect(renderTemplate('{{EventName}} {{Location}}', engineLead({ extra: { EventName: 'Hannover Messe', Location: 'Hannover' } }), {}).text).toBe('Hannover Messe Hannover');
  });
});
