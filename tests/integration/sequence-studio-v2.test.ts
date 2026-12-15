import { afterEach, describe, expect, it } from 'vitest';
import { composeEmail, escapeHtml, renderEmailHtml, renderEmailText } from '@/lib/sequences/email-format';
import { classifyIncoming, countsAsReply, eventTouchTime, isAutoReply, variantFor } from '@/lib/sequences/signals';
import { unsubscribeConfigured, unsubscribeToken, unsubscribeUrl, verifyUnsubscribeToken } from '@/lib/sequences/unsubscribe';
import { DEFAULT_EVENT_PLAN, SEQUENCE_TEMPLATES, eventPlanGraph, templateById } from '@/lib/sequences/templates';
import { unknownVariables, validateSequenceGraph } from '@/lib/sequences/graph';
import { draftToGraph, parseDraft, buildPrompt, AiDraftRequestSchema } from '@/lib/sequences/ai-draft';
import { schedulerHealth } from '@/services/sequence-insights.service';
import { runGraph } from '@/lib/automation/interpreter';
import { triggerMatches } from '@/lib/automation/policy';
import { evaluateConditions } from '@/lib/automation/conditions';
import { SequenceGraphSchema } from '@/models/sequence-graph';
import { engineLead } from './automation-fixtures';

describe('email formatting', () => {
  it('escapes HTML before applying the small markup set', () => {
    const html = renderEmailHtml('Hi <b>x</b> & **bold** *it* [site](https://a.test/?q=1&r=2) [bad](javascript:alert(1))\n\n- one\n- two');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt; &amp;');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>it</em>');
    expect(html).toContain('href="https://a.test/?q=1&amp;r=2"');
    expect(html).not.toMatch(/href="javascript/i); // left as inert text, never a link
    expect(html).toContain('<li>one</li>');
    expect(escapeHtml('"\'<>&')).toBe('&quot;&#39;&lt;&gt;&amp;');
  });

  it('plain text drops the markup but keeps link targets', () => {
    expect(renderEmailText('**Hi** see [docs](https://d.test)')).toBe('Hi see docs (https://d.test)');
  });

  it('adds an opt-out footer, or the unsubscribe link when configured', () => {
    expect(composeEmail('Hi', null).text).toMatch(/reply and let me know\.$/);
    const linked = composeEmail('Hi', 'https://app.test/api/sequences/unsubscribe?t=abc');
    expect(linked.text).toContain('unsubscribe here: https://app.test/api/sequences/unsubscribe?t=abc');
    expect(linked.html).toContain('href="https://app.test/api/sequences/unsubscribe?t=abc"');
  });
});

describe('reply signals', () => {
  it('recognises auto-replies from headers and subjects, not from ordinary Outlook headers', () => {
    expect(isAutoReply({ subject: 'Hello', headers: { 'auto-submitted': 'auto-replied' } })).toBe(true);
    expect(isAutoReply({ subject: 'Hello', headers: { 'auto-submitted': 'no' } })).toBe(false);
    expect(isAutoReply({ subject: 'Automatic reply: away', headers: {} })).toBe(true);
    expect(isAutoReply({ subject: 'Abwesenheitsnotiz', headers: {} })).toBe(true);
    expect(isAutoReply({ subject: 'Re: your note', headers: { 'x-auto-response-suppress': 'All' } })).toBe(false);
    expect(isAutoReply({ subject: 'Re: your note', headers: { precedence: 'bulk' } })).toBe(false);
  });

  it('a human reply wins over an auto-reply; auto-replies follow the policy', () => {
    const ooo = { subject: 'Out of office', headers: {} };
    const human = { subject: 'Re: hi', headers: {} };
    expect(classifyIncoming([])).toEqual({ replied: false, autoReplyOnly: false });
    expect(classifyIncoming([ooo, human])).toEqual({ replied: true, autoReplyOnly: false });
    const onlyOoo = classifyIncoming([ooo]);
    expect(onlyOoo).toEqual({ replied: false, autoReplyOnly: true });
    expect(countsAsReply(onlyOoo, 'stop')).toBe(true);
    expect(countsAsReply(onlyOoo, 'continue')).toBe(false);
  });

  it('A/B assignment is stable and roughly balanced', () => {
    expect(variantFor('r1', 1, 'email_1')).toBe(variantFor('r1', 1, 'email_1'));
    const counts = { A: 0, B: 0 };
    for (let i = 0; i < 1000; i += 1) counts[variantFor(`r${i}`, 1, 'email_1')] += 1;
    expect(counts.A).toBeGreaterThan(400);
    expect(counts.B).toBeGreaterThan(400);
  });

  it('event touch times are wall-clock in the sequence timezone, across DST', () => {
    expect(eventTouchTime('2026-12-20', -7, 9, 'Asia/Kolkata').toISOString()).toBe('2026-12-13T03:30:00.000Z');
    expect(eventTouchTime('2026-12-20', 2, 10, 'UTC').toISOString()).toBe('2026-12-22T10:00:00.000Z');
    // 2027-03-28 is the EU DST switch; 14 days earlier is winter time (UTC+1), the day itself summer (UTC+2).
    expect(eventTouchTime('2027-03-28', -14, 9, 'Europe/Berlin').toISOString()).toBe('2027-03-14T08:00:00.000Z');
    expect(eventTouchTime('2027-03-28', 0, 9, 'Europe/Berlin').toISOString()).toBe('2027-03-28T07:00:00.000Z');
  });
});

describe('unsubscribe tokens', () => {
  const saved = { secret: process.env.SEQUENCE_UNSUBSCRIBE_SECRET, url: process.env.APP_URL };
  afterEach(() => {
    process.env.SEQUENCE_UNSUBSCRIBE_SECRET = saved.secret;
    process.env.APP_URL = saved.url;
    if (saved.secret === undefined) delete process.env.SEQUENCE_UNSUBSCRIBE_SECRET;
    if (saved.url === undefined) delete process.env.APP_URL;
  });

  it('is off without a long secret and an app URL', () => {
    delete process.env.SEQUENCE_UNSUBSCRIBE_SECRET;
    process.env.APP_URL = 'https://app.test';
    expect(unsubscribeConfigured()).toBe(false);
    expect(unsubscribeUrl('w1', 'a@x.test')).toBeNull();
    process.env.SEQUENCE_UNSUBSCRIBE_SECRET = 'short';
    expect(unsubscribeConfigured()).toBe(false);
  });

  it('round-trips, normalises the address, and rejects tampering', () => {
    process.env.SEQUENCE_UNSUBSCRIBE_SECRET = 'x'.repeat(40);
    process.env.APP_URL = 'https://app.test/some/path';
    const token = unsubscribeToken('w1', 'Ana@X.test')!;
    expect(verifyUnsubscribeToken(token)).toEqual({ w: 'w1', e: 'ana@x.test' });
    expect(unsubscribeUrl('w1', 'a@x.test')).toMatch(/^https:\/\/app\.test\/api\/sequences\/unsubscribe\?t=/);
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ w: 'w1', e: 'other@x.test' })).toString('base64url');
    expect(verifyUnsubscribeToken(`${forged}.${sig}`)).toBeNull();
    expect(verifyUnsubscribeToken(`${body}.AAAA`)).toBeNull();
    expect(verifyUnsubscribeToken('garbage')).toBeNull();
    process.env.SEQUENCE_UNSUBSCRIBE_SECRET = 'y'.repeat(40);
    expect(verifyUnsubscribeToken(token)).toBeNull();
  });
});

describe('templates', () => {
  it.each(SEQUENCE_TEMPLATES.map((t) => [t.id, t] as const))('%s is a valid sequence graph', (_id, template) => {
    const graph = template.graph();
    const result = validateSequenceGraph(graph, { hasEvent: template.needsEvent ? true : undefined });
    // Structurally complete; the only thing a template may still ask for is the user's own words.
    expect(result.errors.filter((e) => !/^Replace \[/.test(e.message))).toEqual([]);
    expect(SequenceGraphSchema.safeParse(graph).success).toBe(true);
  });

  it('covers the seven requested starting points', () => {
    expect(SEQUENCE_TEMPLATES.map((t) => t.id).sort()).toEqual(['cold_outreach', 'event_exhibitor', 'new_lead', 'post_event', 'pre_event_meeting', 'product_intro', 're_engagement']);
    expect(templateById('nope')).toBeFalsy();
  });

  it('the event plan uses event-relative waits and needs an event to activate', () => {
    const graph = eventPlanGraph(DEFAULT_EVENT_PLAN);
    const offsets = graph.nodes.filter((n) => n.type === 'delay').map((n) => (n.config as { offsetDays?: number }).offsetDays);
    expect(offsets).toEqual([-30, -14, -7, 0, 2]);
    expect(validateSequenceGraph(graph, { hasEvent: true }).errors).toEqual([]);
    expect(validateSequenceGraph(graph, { hasEvent: false }).errors.some((e) => /event/i.test(e.message))).toBe(true);
  });
});

describe('graph validation additions', () => {
  it('flags unknown variables and incomplete variant B / notify steps', () => {
    expect(unknownVariables('Hi {{FirstName}} {{FristName}} {{ MeetingLink }}')).toEqual(['FristName']);
    const graph = eventPlanGraph([{ offsetDays: 0, channel: 'email', subject: 'Hi {{Frist}}', body: 'x' }]);
    const email = graph.nodes.find((n) => n.type === 'send_email')!;
    (email.config as Record<string, unknown>).variantB = { subject: '', body: 'b' };
    graph.nodes.push({ id: 'n1', type: 'notify', position: { x: 0, y: 0 }, config: { message: '', recipient: 'user', fallbacks: {} } } as never);
    const messages = validateSequenceGraph(graph, { hasEvent: true }).errors.map((e) => e.message).join(' | ');
    expect(messages).toContain('Unknown variable {{Frist}}');
    expect(messages).toContain('Variant B needs a subject and message');
    expect(messages).toContain('Add the notification message');
    expect(messages).toContain('Choose a team member');
  });
});

describe('engine hooks used by sequences', () => {
  it('a custom delay waits until the given time, and skips when it has passed', async () => {
    const graph = eventPlanGraph([{ offsetDays: -7, channel: 'email', subject: 'S', body: 'B' }]);
    const delay = graph.nodes.find((n) => n.type === 'delay')!;
    const now = new Date('2026-12-09T00:00:00.000Z');
    const input = {
      graph, startAt: delay.id, lead: engineLead({}), completed: new Set<string>(), approved: new Set<string>(),
      handlers: { send_email: async () => ({ message: 'sent' }) }, executionId: 'x', simulate: false, now,
      isStart: (type: string) => type === 'sequence.start',
    };
    const future = await runGraph({ ...input, delayUntil: () => new Date('2026-12-10T00:00:00.000Z') } as never);
    expect(future.status).toBe('waiting');
    expect(future.resumeAt?.toISOString()).toBe('2026-12-10T00:00:00.000Z');
    const past = await runGraph({ ...input, simulate: true, delayUntil: () => new Date('2026-12-01T00:00:00.000Z') } as never);
    expect(past.steps[0]).toMatchObject({ nodeId: delay.id, status: 'skipped' });
  });

  it('sequence triggers match any sequence or only the chosen one', () => {
    const event = { trigger: 'sequence.replied', workspaceId: 'w1', sequenceId: 's1', lead: engineLead({}), occurredAt: '2026-12-12T00:00:00.000Z' } as never;
    expect(triggerMatches({ type: 'sequence.replied', config: {} } as never, event)).toBe(true);
    expect(triggerMatches({ type: 'sequence.replied', config: { sequenceId: 's1' } } as never, event)).toBe(true);
    expect(triggerMatches({ type: 'sequence.replied', config: { sequenceId: 's2' } } as never, event)).toBe(false);
    expect(triggerMatches({ type: 'sequence.completed', config: {} } as never, event)).toBe(false);
  });

  it('signal conditions read only confirmed facts ("true"), never unknown ones', () => {
    const lead = engineLead({ extra: { bounced: 'true', meetingBooked: '' } });
    const is = (field: string) => evaluateConditions({ combinator: 'and', rules: [{ field, operator: 'eq', value: true }] } as never, lead, new Date());
    expect(is('bounced')).toBe(true);
    expect(is('meetingBooked')).toBe(false);
    expect(is('autoReplied')).toBe(false);
  });
});

describe('scheduler health', () => {
  const now = new Date('2026-12-12T10:00:00.000Z');
  const beat = (over: Record<string, unknown> = {}) => ({ name: 'sequences', lastStartedAt: now, lastFinishedAt: now, lastSuccessAt: now, lastError: null, lastProcessed: 3, ...over }) as never;
  it('reports each state honestly', () => {
    expect(schedulerHealth(false, beat(), { overdue: 0 }, now).status).toBe('disabled');
    expect(schedulerHealth(true, 'missing', { overdue: 0 }, now).status).toBe('unknown');
    expect(schedulerHealth(true, 'missing', { overdue: 4 }, now).status).toBe('delayed');
    expect(schedulerHealth(true, null, { overdue: 0 }, now).status).toBe('never');
    expect(schedulerHealth(true, beat(), { overdue: 0 }, now).status).toBe('healthy');
    expect(schedulerHealth(true, beat({ lastSuccessAt: new Date(now.getTime() - 10 * 60_000) }), { overdue: 0 }, now).status).toBe('delayed');
    expect(schedulerHealth(true, beat({ lastError: 'boom', lastSuccessAt: new Date(now.getTime() - 60_000) }), { overdue: 0 }, now)).toMatchObject({ status: 'failing', lastError: 'boom' });
  });
});

describe('AI drafts', () => {
  const draft = { name: 'Expo follow-up', emails: [{ waitDays: 0, subject: 'Hi {{FirstName}}', body: 'See you at {{EventName}}.\n\n{{SenderName}}' }, { waitDays: 3, subject: 'Following up', body: 'Any thoughts?' }] };

  it('parses valid JSON and turns it into a valid graph with reply stops', () => {
    const parsed = parseDraft(JSON.stringify(draft));
    const graph = draftToGraph(parsed, true);
    expect(validateSequenceGraph(graph).errors).toEqual([]);
    expect(graph.nodes.filter((n) => n.type === 'send_email')).toHaveLength(2);
    expect(graph.nodes.some((n) => n.type === 'call_task')).toBe(true);
    expect(graph.nodes.some((n) => n.type === 'condition')).toBe(true);
  });

  it('rejects invalid JSON, schema violations and unknown placeholders', () => {
    expect(() => parseDraft('not json')).toThrow(/valid JSON/);
    expect(() => parseDraft(JSON.stringify({ name: 'x', emails: [] }))).toThrow();
    expect(() => parseDraft(JSON.stringify({ ...draft, emails: [{ waitDays: 0, subject: 'Hi {{Name}}', body: 'b' }] }))).toThrow(/unknown placeholders/);
    expect(() => parseDraft(JSON.stringify({ ...draft, emails: [{ waitDays: 0, subject: 'two\nlines', body: 'b' }] }))).toThrow();
  });

  it('the prompt names the allowed variables and the requested count', () => {
    const prompt = buildPrompt(AiDraftRequestSchema.parse({ goal: 'Book demos with exhibitors', emails: 2, eventName: 'Expo' }));
    expect(prompt).toContain('exactly 2 email(s)');
    expect(prompt).toContain('{{MeetingLink}}');
    expect(prompt).toContain('{{EventName}}');
  });
});

describe('auto layout', () => {
  it('stacks steps by depth, keeps yes left of no, and places stray steps below', async () => {
    const { layoutGraph } = await import('@/lib/automation/layout');
    const { SEQUENCE_TEMPLATE_GRAPH } = await import('@/lib/sequences/graph');
    const { isSequenceStart } = await import('@/models/sequence-graph');
    const graph = SEQUENCE_TEMPLATE_GRAPH();
    graph.nodes.push({ id: 'stray', type: 'stop', position: { x: 0, y: 0 }, config: {} } as never);
    const pos = layoutGraph(graph, isSequenceStart);
    expect(Object.keys(pos).sort()).toEqual(graph.nodes.map((n) => n.id).sort());
    for (const e of graph.edges) expect(pos[e.target].y).toBeGreaterThan(pos[e.source].y);
    const cond = graph.edges.filter((e) => e.source === 'replied');
    const yes = cond.find((e) => e.branch === 'yes')!, no = cond.find((e) => e.branch === 'no')!;
    if (pos[yes.target].y === pos[no.target].y) expect(pos[yes.target].x).toBeLessThan(pos[no.target].x);
    expect(pos.stray.y).toBeGreaterThan(Math.max(...graph.nodes.filter((n) => n.id !== 'stray').map((n) => pos[n.id].y)));
  });
});

describe('template placeholders', () => {
  it('flags bracketed writing prompts but not markdown links', async () => {
    const { templatePlaceholders } = await import('@/lib/sequences/graph');
    expect(templatePlaceholders('on **x**: [your value in one line].')).toEqual(['[your value in one line]']);
    expect(templatePlaceholders('See [your guide](https://x.test) and [Insert case study]')).toEqual(['[Insert case study]']);
    expect(templatePlaceholders('Hi {{FirstName}}, [1] footnote')).toEqual([]);
  });

  it('a template cannot be activated until its prompt is replaced', async () => {
    const { SEQUENCE_TEMPLATES } = await import('@/lib/sequences/templates');
    const { validateSequenceGraph } = await import('@/lib/sequences/graph');
    const cold = SEQUENCE_TEMPLATES.find((t) => t.id === 'cold_outreach')!.graph();
    expect(validateSequenceGraph(cold, {}).errors.some((e) => /Replace \[your value in one line\]/.test(e.message))).toBe(true);
    const fixed = { ...cold, nodes: cold.nodes.map((n) => n.type === 'send_email' ? { ...n, config: { ...n.config, body: String((n.config as { body: string }).body).replace('[your value in one line]', 'faster customs clearance') } } : n) };
    expect(validateSequenceGraph(fixed, {}).errors.some((e) => /Replace/.test(e.message))).toBe(false);
  });
});

describe('sequence endpoint limits', () => {
  it('allows five test sends per ten minutes per user, then answers 429 with a wait time', async () => {
    const { enforceSequenceLimit, resetSequenceLimits } = await import('@/lib/sequences/rate-limit');
    resetSequenceLimits();
    const t0 = Date.UTC(2026, 11, 12, 10);
    for (let i = 0; i < 5; i++) enforceSequenceLimit('test-send', 'u1', t0 + i);
    expect(() => enforceSequenceLimit('test-send', 'u1', t0 + 10)).toThrow(/Too many test emails. Try again in 10 minutes/);
    expect(() => enforceSequenceLimit('test-send', 'u2', t0 + 10)).not.toThrow();
    expect(() => enforceSequenceLimit('test-send', 'u1', t0 + 10 * 60_000 + 1)).not.toThrow();
    resetSequenceLimits();
  });
});
