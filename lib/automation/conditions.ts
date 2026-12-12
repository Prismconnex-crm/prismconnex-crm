import type { ConditionGroup, ConditionRule, EngineLead } from '@/models/automation';

const DAY_MS = 86_400_000;

function fieldValue(rule: ConditionRule, lead: EngineLead, now: Date): string | number | boolean | null {
  switch (rule.field) {
    case 'daysSinceUpdate': return Math.floor((now.getTime() - new Date(lead.updatedAt).getTime()) / DAY_MS);
    case 'hasEmail': return Boolean(lead.email?.trim());
    case 'score': return lead.score;
    case 'replied': case 'bounced': case 'autoReplied': case 'meetingBooked': return lead.extra?.[rule.field] === 'true';
    case 'lastTask': return lead.extra?.lastTask ?? null;
    default: return lead[rule.field] ?? null;
  }
}

function isGroup(rule: ConditionRule | ConditionGroup): rule is ConditionGroup {
  return 'combinator' in rule;
}

function test(rule: ConditionRule, lead: EngineLead, now: Date): boolean {
  const actual = fieldValue(rule, lead, now);
  const expected = rule.value;
  const empty = actual === null || actual === '' || actual === false;
  const lower = (v: unknown) => String(v ?? '').toLowerCase();
  switch (rule.operator) {
    case 'is_empty': return empty;
    case 'is_not_empty': return !empty;
    case 'eq': return typeof actual === 'string' ? lower(actual) === lower(expected) : actual === expected || (typeof actual === 'number' && Number(expected) === actual);
    case 'neq': return !test({ ...rule, operator: 'eq' }, lead, now);
    case 'contains': return actual !== null && lower(actual).includes(lower(expected));
    case 'not_contains': return actual === null || !lower(actual).includes(lower(expected));
    case 'in': return Array.isArray(expected) && actual !== null && expected.map(lower).includes(lower(actual));
    case 'gt': case 'gte': case 'lt': case 'lte': {
      const a = Number(actual), b = Number(expected);
      if (actual === null || Number.isNaN(a) || Number.isNaN(b)) return false;
      return rule.operator === 'gt' ? a > b : rule.operator === 'gte' ? a >= b : rule.operator === 'lt' ? a < b : a <= b;
    }
  }
}

/** An undefined or empty group always matches. */
export function evaluateConditions(group: ConditionGroup | undefined, lead: EngineLead, now: Date): boolean {
  if (!group || group.rules.length === 0) return true;
  const results = group.rules.map((rule) => (isGroup(rule) ? evaluateConditions(rule, lead, now) : test(rule, lead, now)));
  return group.combinator === 'and' ? results.every(Boolean) : results.some(Boolean);
}
