/**
 * End-to-end lifecycle of one graph-sequence recipient through the real
 * SequenceGraphRunner, against a stateful in-memory stand-in for the
 * repository that mirrors its SQL rules:
 *  - a tick only claims an `active` recipient that is due (status → processing),
 *  - the SequenceStepLog row is the at-most-once claim for each step,
 *  - `finish` only applies while the recipient is still `processing`.
 * No database, mailbox or Automation engine is touched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  repo: {} as Record<string, ReturnType<typeof vi.fn>>,
  ownerTenant: vi.fn(), currentLead: vi.fn(), sender: vi.fn(), send: vi.fn(), incoming: vi.fn(), bounced: vi.fn(),
  notify: vi.fn(), member: vi.fn(), emit: vi.fn(),
}));
vi.mock('@/repositories/sequence-graph.repository', () => ({ SequenceGraphRepository: m.repo }));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: { ownerTenant: m.ownerTenant } }));
vi.mock('@/repositories/automation.repository', () => ({ AutomationRepository: { currentLead: m.currentLead } }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { sender: m.sender } }));
vi.mock('@/services/gmail-integration.service', () => ({ GmailIntegrationService: { incomingSince: m.incoming, bouncedSince: m.bounced, sendRichMessage: (_t: unknown, msg: { to: string; subject: string }) => m.send(msg.to, msg.subject) } }));
vi.mock('@/services/outlook-integration.service', () => ({ OutlookIntegrationService: { incomingSince: m.incoming, bouncedSince: m.bounced, sendRichMessage: vi.fn() } }));
vi.mock('@/services/sequence-events', () => ({ emitSequenceEvent: m.emit }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { createSystem: m.notify } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { membership: { findFirst: m.member } } }));

import { SequenceGraphRunner } from '@/services/sequence-graph-runner';
import { linearToGraph } from '@/lib/sequences/graph';
import type { SequenceGraph } from '@/models/sequence-graph';
import { engineLead } from './automation-fixtures';

// Wednesday 2026-12-09 10:00 Asia/Kolkata (04:30Z), inside the 9–17 sending window.
const T0 = new Date('2026-12-09T04:30:00.000Z');
const settings = { stopOnReply: true, stopOnStatuses: ['CONVERTED', 'LOST'], reenroll: { mode: 'never' }, exclusive: true };
const config = { mode: 'graph', name: 'Lifecycle', ownerId: 'u1', provider: 'gmail', timezone: 'Asia/Kolkata', startHour: 9, endHour: 17, weekdays: [1, 2, 3, 4, 5], dailyLimit: 50, connectionId: 'c1', senderEmail: 'owner@x.test', settings, revision: 1, publishedVersion: 1 };
const HUMAN_REPLY = { subject: 'Re: Hi Ana', headers: {} };

/** First email → wait 5 minutes → follow-up email → end. */
function fiveMinuteGraph(): SequenceGraph {
  const graph = linearToGraph([{ waitDays: 0, subject: 'Hi {{FirstName}}', body: 'Hello' }, { waitDays: 1, subject: 'Following up', body: 'Body' }]);
  const wait = graph.nodes.find((n) => n.type === 'delay');
  if (!wait) throw new Error('template has no wait step');
  (wait as { config: unknown }).config = { amount: 5, unit: 'minutes' };
  return graph;
}

type State = { status: string; cursor: string | null; nextAt: Date; context: Record<string, unknown>; note: string | null };
let state: State;
let log: Map<string, string>;
let sent: { to: string; subject: string; at: Date }[];

function installRepo(graph: SequenceGraph) {
  const done = () => new Set(Array.from(log).filter(([, s]) => s === 'succeeded' || s === 'skipped').map(([id]) => id));
  Object.assign(m.repo, {
    version: vi.fn(async () => ({ graph, settings })),
    completedNodes: vi.fn(async () => done()),
    claimStep: vi.fn(async (_k: unknown, node: { id: string }) => {
      const current = log.get(node.id);
      if (current === undefined || current === 'failed' || current === 'waiting') { log.set(node.id, 'running'); return 'claimed'; }
      return current === 'running' ? 'interrupted' : 'done';
    }),
    logSteps: vi.fn(async (_k: unknown, steps: { nodeId: string; status: string }[]) => {
      for (const step of steps) {
        const next = step.status === 'awaiting_approval' ? 'waiting' : step.status;
        const prev = log.get(step.nodeId);
        if (prev && ['succeeded', 'skipped', 'uncertain'].includes(prev) && next === 'waiting') continue;
        log.set(step.nodeId, next);
      }
    }),
    finish: vi.fn(async (_c: unknown, patch: { status: string; cursor: string | null; nextAt?: Date; note?: string; context?: Record<string, unknown> }) => {
      if (state.status !== 'processing') return; // WHERE status='processing'
      state = { status: patch.status, cursor: patch.cursor, nextAt: patch.nextAt ?? new Date(), context: patch.context ?? state.context, note: patch.note ?? null };
    }),
    attempts: vi.fn(async () => 1),
    sentToday: vi.fn(async () => sent.length),
    lastSendAt: vi.fn(async () => sent.at(-1)?.at ?? null),
    isSuppressed: vi.fn(async () => false),
    meetingSince: vi.fn(async () => false),
    suppress: vi.fn(), pauseForSystem: vi.fn(async () => true), createTask: vi.fn(), task: vi.fn(),
  });
}

function claimFor() {
  return {
    sequence: { id: 's1', workspaceId: 'w1', name: 'Lifecycle', status: 'active', updatedAt: '', config },
    recipient: { id: 'r1', sequenceId: 's1', workspaceId: 'w1', data: { kind: 'lead', sourceId: 'l1', email: 'ana@x.test', firstName: 'Ana', companyName: 'Acme' }, status: 'processing', stepIndex: 0, nextAt: state.nextAt.toISOString(), startedAt: T0.toISOString(), updatedAt: '', note: null, cursor: state.cursor, version: 1, enrollment: 1, context: state.context, endedAt: null },
  };
}

/** One scheduler tick at `at`: claims the recipient only if active and due, like the SQL claim. */
async function tick(at: Date): Promise<boolean> {
  vi.setSystemTime(at);
  if (state.status !== 'active' || state.nextAt > at) return false;
  state.status = 'processing';
  await SequenceGraphRunner.run(claimFor() as never, at);
  return true;
}
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  state = { status: 'active', cursor: 'start', nextAt: T0, context: {}, note: null };
  log = new Map();
  sent = [];
  installRepo(fiveMinuteGraph());
  m.ownerTenant.mockResolvedValue({ workspaceId: 'w1', userId: 'u1', email: 'owner@x.test', role: 'SALES_REP' });
  m.currentLead.mockResolvedValue(engineLead({ id: 'l1', fullName: 'Ana Silva', email: 'ana@x.test', status: 'CONTACTED' }));
  m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'owner@x.test' });
  m.send.mockImplementation(async (to: string, subject: string) => { sent.push({ to, subject, at: new Date() }); return { id: `msg${sent.length}` }; });
  m.incoming.mockResolvedValue([]);
  m.bounced.mockResolvedValue(false);
  m.notify.mockResolvedValue({ id: 'n1' });
  m.emit.mockResolvedValue(undefined);
  m.member.mockResolvedValue({ userId: 'u1' });
});
afterEach(() => { vi.useRealTimers(); });

describe('graph sequence lifecycle (send → wait → reply/no reply → end)', () => {
  it('a reply during the wait stops the follow-up, notifies the owner and triggers Automation once', async () => {
    expect(await tick(T0)).toBe(true);
    expect(sent).toEqual([expect.objectContaining({ to: 'ana@x.test', subject: 'Hi Ana' })]);
    expect(state).toMatchObject({ status: 'active' });
    expect(state.nextAt.getTime()).toBeGreaterThan(T0.getTime());

    // Not due yet: a tick one minute later does nothing.
    expect(await tick(minutes(1))).toBe(false);

    // The person replies; the next due tick detects it before the follow-up.
    m.incoming.mockResolvedValue([HUMAN_REPLY]);
    expect(await tick(new Date(Math.max(state.nextAt.getTime(), minutes(5).getTime())))).toBe(true);
    expect(state).toMatchObject({ status: 'replied', cursor: null });
    expect(sent).toHaveLength(1);
    expect(m.notify).toHaveBeenCalledOnce();
    expect(m.emit).toHaveBeenCalledOnce();
    expect(m.emit).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'sequence.replied', sequenceId: 's1', recipientId: 'r1', enrollment: 1 }));

    // Later ticks never pick the person up again.
    for (const at of [minutes(10), minutes(60 * 24)]) expect(await tick(at)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('without a reply the follow-up goes out after the wait and the sequence completes', async () => {
    await tick(T0);
    const due = state.nextAt;
    expect(due.getTime() - T0.getTime()).toBeGreaterThanOrEqual(5 * 60_000);
    await tick(due);
    expect(sent.map((s) => s.subject)).toEqual(['Hi Ana', 'Following up']);
    expect(state).toMatchObject({ status: 'completed', cursor: null });
    expect(m.emit).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'sequence.completed' }));
    expect(await tick(minutes(60))).toBe(false);
    expect(sent).toHaveLength(2);
  });

  it('a crash right after a send is never resent: the retry goes to review', async () => {
    // The provider accepts the email, then the worker dies before logging it.
    m.repo.logSteps.mockRejectedValueOnce(new Error('worker crashed'));
    await tick(T0).catch(() => undefined);
    expect(sent).toHaveLength(1);
    expect(log.get(Array.from(log.keys())[0])).toBe('running');

    // The 5-minute lease expires; the scheduler claims the recipient again.
    state.status = 'active';
    state.nextAt = minutes(6);
    state.cursor = state.cursor ?? 'start';
    await tick(minutes(6));
    expect(sent).toHaveLength(1);
    expect(state.status).toBe('review');
  });

  it('two schedulers firing at once still send the first email only once', async () => {
    const results = await Promise.all([tick(T0), tick(T0)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
});
