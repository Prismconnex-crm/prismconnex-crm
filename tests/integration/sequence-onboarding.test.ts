import { describe, expect, it } from 'vitest';
import {
  buildOnboarding, emailStepProblems, helpCenter, mailboxProblem, personalizationGaps, settingsFingerprint, settingsProblems,
  type HelpFacts, type OnboardingFacts, type TrackedSequence,
} from '@/lib/sequences/onboarding';
import { linearToGraph, SEQUENCE_TEMPLATE_GRAPH } from '@/lib/sequences/graph';
import { SequenceGraphSettingsSchema, type GraphSequenceConfig } from '@/models/sequence-graph';
import type { SenderOption } from '@/models/sequence';
import { pickTracked } from '@/services/sequence-onboarding.service';

const gmail: SenderOption = { provider: 'gmail', email: 'me@x.test', ready: true, connected: true, readAccess: true, sendAccess: true, state: 'connected', lastError: null };
const none: SenderOption[] = [{ provider: 'gmail', email: 'Not connected', ready: false, connected: false, readAccess: false, sendAccess: false, state: 'not_connected', lastError: null }];

function config(over: Partial<GraphSequenceConfig> = {}): GraphSequenceConfig {
  return {
    mode: 'graph', name: 'Q1 outreach', provider: 'gmail', eventName: '', timezone: 'Asia/Kolkata', startHour: 9, endHour: 17,
    weekdays: [1, 2, 3, 4, 5], dailyLimit: 50, minGapMinutes: 0, senderName: '', replyTo: '', meetingLink: '', event: null,
    graph: linearToGraph([{ waitDays: 0, subject: 'Hello there', body: 'A short note.' }]),
    settings: SequenceGraphSettingsSchema.parse({}), ownerId: 'u1', revision: 3, ...over,
  };
}
function tracked(over: Partial<TrackedSequence> = {}, cfg: Partial<GraphSequenceConfig> = {}): TrackedSequence {
  return { id: 's1', name: 'Q1 outreach', status: 'draft', config: config(cfg), recipients: { eligible: 0, enrolled: 0, rejected: [] }, executed: 0, ...over };
}
const facts = (over: Partial<OnboardingFacts> = {}): OnboardingFacts => ({
  senders: [gmail], dispatcherEnabled: true, scheduler: { status: 'healthy', message: 'The scheduler is running.' }, tracked: null, candidates: [], ...over,
});
const status = (o: ReturnType<typeof buildOnboarding>) => Object.fromEntries(o.steps.map((s) => [s.id, s.status]));
const reviewed = (c: GraphSequenceConfig) => ({ settingsReviewed: { at: '2026-12-14T10:00:00.000Z', fingerprint: settingsFingerprint(c) } });

describe('getting started: eight tracked steps', () => {
  it('a new user: nothing done, sequence steps blocked until a sequence exists', () => {
    const o = buildOnboarding(facts({ senders: none }));
    expect(o.total).toBe(8);
    expect(o.done).toBe(0);
    expect(status(o)).toEqual({ mailbox: 'pending', create: 'pending', steps: 'blocked', recipients: 'blocked', settings: 'blocked', preview: 'blocked', activate: 'blocked', monitor: 'blocked' });
    expect(o.next?.id).toBe('mailbox');
    expect(o.steps[0].action).toEqual({ kind: 'integrations' });
    expect(o.steps[1].action).toEqual({ kind: 'create' });
  });

  it('a fresh draft: email steps done when valid, recipients/settings/test still to do, activation blocked', () => {
    const o = buildOnboarding(facts({ tracked: tracked() }));
    expect(status(o)).toMatchObject({ mailbox: 'done', create: 'done', steps: 'done', recipients: 'pending', settings: 'pending', preview: 'pending', activate: 'blocked', monitor: 'blocked' });
    expect(o.done).toBe(3);
    expect(o.percent).toBe(38);
    expect(o.steps.find((s) => s.id === 'activate')!.reason).toContain('recipients');
    expect(o.steps.find((s) => s.id === 'recipients')!.action).toEqual({ kind: 'open', view: 'recipients', sequenceId: 's1' });
  });

  it('email steps are not done while the template still has prompts or variables without fallbacks', () => {
    const t = tracked({}, { graph: SEQUENCE_TEMPLATE_GRAPH() });
    const o = buildOnboarding(facts({ tracked: t }));
    expect(o.steps[2].status).toBe('pending');
    expect(o.steps[2].problems.join(' ')).toMatch(/fallback for \{\{CompanyName\}\}/);
  });

  it('recipients: only eligible people count, with the reasons others were rejected', () => {
    const rejected = [{ reason: 'suppressed or unsubscribed', count: 2 }, { reason: 'missing, without a valid email address, or listed twice', count: 1 }];
    const none = buildOnboarding(facts({ tracked: tracked({ recipients: { eligible: 0, enrolled: 0, rejected } }) }));
    expect(none.steps[3]).toMatchObject({ status: 'pending', reason: 'None of the chosen people can be emailed.' });
    expect(none.steps[3].problems).toContain('2 skipped: suppressed or unsubscribed');
    const some = buildOnboarding(facts({ tracked: tracked({ recipients: { eligible: 1, enrolled: 0, rejected } }) }));
    expect(some.steps[3].status).toBe('done');
  });

  it('settings: done only when confirmed AND unchanged since; a later change asks for a new review', () => {
    const c = config();
    const ok = buildOnboarding(facts({ tracked: tracked({}, { onboarding: reviewed(c) }) }));
    expect(ok.steps[4].status).toBe('done');
    const changed = buildOnboarding(facts({ tracked: tracked({}, { onboarding: reviewed(c), dailyLimit: 20 }) }));
    expect(changed.steps[4]).toMatchObject({ status: 'pending', reason: 'Settings changed since you confirmed them.' });
  });

  it('test: done only after the provider accepted one; blocked while the sequence mailbox is not ready', () => {
    expect(buildOnboarding(facts({ tracked: tracked({}, { onboarding: { testAccepted: { at: 'x', to: 'me@x.test' } } }) })).steps[5].status).toBe('done');
    const blocked = buildOnboarding(facts({ senders: none, tracked: tracked() })).steps[5];
    expect(blocked.status).toBe('blocked');
    expect(blocked.reason).toContain('Gmail is not connected');
  });

  it('activation: pending when everything is ready, done once live; never inferred from another sequence', () => {
    const c = config();
    const ready = tracked({ recipients: { eligible: 3, enrolled: 0, rejected: [] } }, { onboarding: reviewed(c) });
    expect(buildOnboarding(facts({ tracked: ready })).steps[6].status).toBe('pending');
    expect(buildOnboarding(facts({ tracked: ready, dispatcherEnabled: false })).steps[6].reason).toContain('scheduled sending is turned off');
    expect(buildOnboarding(facts({ tracked: { ...ready, status: 'active', recipients: { eligible: 0, enrolled: 3, rejected: [] } } })).steps[6].status).toBe('done');
  });

  it('monitor: needs a genuine execution AND a review of Activity; a reply is not required', () => {
    const live = (over: Partial<TrackedSequence>, onboarding = {}) => buildOnboarding(facts({ tracked: tracked({ status: 'active', recipients: { eligible: 0, enrolled: 1, rejected: [] }, ...over }, { launchedAt: 'x', onboarding }) })).steps[7];
    expect(live({ executed: 0 })).toMatchObject({ status: 'pending', reason: expect.stringContaining('Waiting for the first step') });
    expect(live({ executed: 1 })).toMatchObject({ status: 'pending', reason: 'Steps have run. Open Activity to review them.' });
    expect(live({ executed: 1 }, { activityReviewedAt: 'x' }).status).toBe('done');
    const stuck = buildOnboarding(facts({ scheduler: { status: 'delayed', message: 'No successful scheduler run in the last 5 minutes.' }, tracked: tracked({ status: 'active' }, { launchedAt: 'x' }) })).steps[7];
    expect(stuck).toMatchObject({ status: 'blocked', reason: expect.stringContaining('No successful scheduler run') });
  });

  it('all eight genuinely done → complete', () => {
    const c = config({ launchedAt: 'x' });
    const o = buildOnboarding(facts({ tracked: tracked({ status: 'active', executed: 2, recipients: { eligible: 0, enrolled: 2, rejected: [] } },
      { launchedAt: 'x', onboarding: { ...reviewed(c), testAccepted: { at: 'x', to: 'me@x.test' }, activityReviewedAt: 'x' } }) }));
    expect(o.done).toBe(8);
    expect(o.percent).toBe(100);
    expect(o.complete).toBe(true);
    expect(o.next).toBeNull();
  });
});

describe('onboarding rules', () => {
  it('mailbox problems say what is wrong', () => {
    expect(mailboxProblem(gmail)).toBeNull();
    expect(mailboxProblem({ ...gmail, ready: false, connected: false, state: 'expired' })).toMatch(/authorization has expired/);
    expect(mailboxProblem({ ...gmail, ready: false, readAccess: false })).toMatch(/without read access/);
    expect(mailboxProblem(undefined, 'outlook')).toBe('Outlook Mail is not connected.');
  });

  it('settings problems: timezone, hours, days, gap, and nothing stopping a reply', () => {
    expect(settingsProblems(config(), [gmail])).toEqual([]);
    const bad = settingsProblems(config({ timezone: 'Mars/Base', weekdays: [], minGapMinutes: 200, startHour: 9, endHour: 11, settings: { ...SequenceGraphSettingsSchema.parse({}), stopOnReply: false } }), [gmail]);
    expect(bad.join(' ')).toMatch(/not a valid timezone/);
    expect(bad.join(' ')).toMatch(/at least one sending day/);
    expect(bad.join(' ')).toMatch(/longer than the daily sending window/);
    expect(bad.join(' ')).toMatch(/Nothing stops a person who replies/);
    // Branching on Replied is a valid alternative to stop-on-reply.
    expect(settingsProblems(config({ graph: SEQUENCE_TEMPLATE_GRAPH(), settings: { ...SequenceGraphSettingsSchema.parse({}), stopOnReply: false } }), [gmail]).join(' ')).not.toMatch(/Nothing stops/);
  });

  it('personalization: config-backed variables and fallbacks count as covered', () => {
    const graph = linearToGraph([{ waitDays: 0, subject: 'Hi {{FirstName}}', body: 'See you at {{EventName}} — {{SenderName}}' }]);
    expect(personalizationGaps(config({ graph }))).toEqual([expect.stringContaining('{{FirstName}}, {{EventName}}')]);
    expect(personalizationGaps(config({ graph, eventName: 'Expo' }))).toEqual([expect.stringContaining('{{FirstName}}')]);
    (graph.nodes.find((n) => n.type === 'send_email')!.config as { fallbacks?: Record<string, string> }).fallbacks = { FirstName: 'there' };
    expect(personalizationGaps(config({ graph, eventName: 'Expo' }))).toEqual([]);
    expect(emailStepProblems(config({ graph: { nodes: [], edges: [] } }))).toContain('Add at least one email step.');
  });

  it('the tracked sequence is the latest one chosen, else the most recently updated, never an archived one', () => {
    const row = (id: string, status: string, selectedAt?: string) => ({ id, name: id, status, updatedAt: '', config: config({ onboarding: selectedAt ? { selectedAt } : undefined }) });
    expect(pickTracked([row('a', 'archived'), row('b', 'draft'), row('c', 'active')])?.id).toBe('b');
    expect(pickTracked([row('b', 'draft'), row('c', 'active', '2026-12-14T01:00:00Z'), row('d', 'draft', '2026-12-13T01:00:00Z')])?.id).toBe('c');
    expect(pickTracked([row('a', 'archived', '2026-12-14T01:00:00Z')])).toBeNull();
  });
});

describe('help center', () => {
  const help = (over: Partial<HelpFacts> = {}) => helpCenter({ ...facts(), review: [], autoPaused: [], stalled: [], failures: [], ...over });
  const active = (items: ReturnType<typeof help>) => items.filter((i) => i.active).map((i) => i.id);

  it('quiet when nothing is wrong, and lists every common problem', () => {
    const items = help({ tracked: tracked() });
    expect(active(items)).toEqual([]);
    expect(items.map((i) => i.id)).toEqual(['mailbox', 'permissions', 'scheduler-off', 'scheduler-delayed', 'settings', 'review', 'not-sending', 'rate-limit', 'personalization', 'suppressed', 'reply', 'failures']);
  });

  it('shows the real error and a direct action', () => {
    const items = help({
      senders: [{ ...gmail, ready: false, connected: false, state: 'expired' }],
      scheduler: { status: 'failing', message: 'The last scheduler run failed: connect ECONNREFUSED' },
      review: [{ sequenceId: 's9', name: 'Expo', count: 2 }],
      autoPaused: [{ sequenceId: 's8', name: 'Old', reason: 'The Gmail mailbox was disconnected.' }],
      failures: [{ sequenceId: 's7', name: 'Promo', message: 'Gmail rate limit reached (429)', at: 'x' }, { sequenceId: 's6', name: 'Other', message: 'Recipient address rejected', at: 'x' }],
      tracked: tracked({ recipients: { eligible: 1, enrolled: 0, rejected: [{ reason: 'suppressed or unsubscribed', count: 1 }] } }),
    });
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(active(items)).toEqual(expect.arrayContaining(['mailbox', 'scheduler-delayed', 'review', 'not-sending', 'rate-limit', 'suppressed', 'failures']));
    expect(byId.mailbox.detail).toMatch(/authorization has expired/);
    expect(byId['scheduler-delayed'].detail).toContain('ECONNREFUSED');
    expect(byId.review.action).toEqual({ kind: 'open', sequenceId: 's9', view: 'recipients' });
    expect(byId['rate-limit'].detail).toContain('429');
    expect(byId.failures.detail).toContain('Recipient address rejected');
    expect(byId['not-sending'].detail).toContain('paused automatically');
  });
});
