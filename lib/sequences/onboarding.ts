/**
 * Getting-started guide and help center for Sequence Studio — pure rules.
 *
 * Every step is decided from real state gathered by
 * services/sequence-onboarding.service.ts: the live mailbox connection, the
 * tracked sequence's own graph and settings, recipients that would really be
 * enrolled, a test email the provider accepted, and step logs that actually
 * ran. Nothing is ticked because the user clicked a tip, and sequence-specific
 * steps all look at ONE tracked sequence, so an unrelated sequence can never
 * satisfy them.
 */
import type { GraphSequenceConfig, SequenceGraph } from '@/models/sequence-graph';
import type { SenderOption } from '@/models/sequence';
import { validateSequenceGraph } from '@/lib/sequences/graph';

export const ONBOARDING_STEP_IDS = ['mailbox', 'create', 'steps', 'recipients', 'settings', 'preview', 'activate', 'monitor'] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number];
export type StepStatus = 'done' | 'pending' | 'blocked';
/** Where a step's button goes. `open` opens the tracked sequence in the builder at a view. */
export type OnboardingView = 'builder' | 'recipients' | 'settings' | 'preview' | 'activate' | 'activity';
export type OnboardingAction = { kind: 'integrations' } | { kind: 'create' } | { kind: 'open'; view: OnboardingView; sequenceId: string };

export type OnboardingStep = {
  id: OnboardingStepId; title: string; detail: string; status: StepStatus;
  /** Why it is pending or blocked, in the user's terms. */
  reason: string | null;
  /** Concrete problems to fix (validation messages, rejected recipients…). */
  problems: string[];
  actionLabel: string; action: OnboardingAction | null;
};

export type SchedulerStatus = 'disabled' | 'healthy' | 'delayed' | 'failing' | 'never' | 'unknown';

export type TrackedSequence = {
  id: string; name: string; status: string; config: GraphSequenceConfig;
  /** Draft: chosen people who would really be enrolled. Live: people enrolled. */
  recipients: { eligible: number; enrolled: number; rejected: { reason: string; count: number }[] };
  /** Email/task steps that really ran (succeeded or uncertain) for this sequence. */
  executed: number;
};

export type OnboardingFacts = {
  senders: SenderOption[];
  dispatcherEnabled: boolean;
  scheduler: { status: SchedulerStatus; message: string };
  tracked: TrackedSequence | null;
  /** Conditional sequences the user owns (choices for the tracked sequence). */
  candidates: { id: string; name: string; status: string }[];
};

export type Onboarding = {
  steps: OnboardingStep[];
  done: number; total: number; percent: number; complete: boolean;
  next: OnboardingStep | null;
  tracked: { id: string; name: string; status: string } | null;
  candidates: OnboardingFacts['candidates'];
};

const PROVIDER: Record<string, string> = { gmail: 'Gmail', outlook: 'Outlook Mail', microsoft365: 'Microsoft 365' };
const LIVE = ['active', 'paused', 'completed'];

/** One sentence on why a mailbox cannot be used, or null when it is ready. */
export function mailboxProblem(sender: SenderOption | undefined, provider?: string): string | null {
  const name = PROVIDER[sender?.provider ?? provider ?? ''] ?? 'The mailbox';
  if (sender?.ready) return null;
  if (!sender || sender.state === 'not_connected' || (!sender.connected && !sender.state)) return `${name} is not connected.`;
  if (sender.state === 'expired') return `${name} authorization has expired. Reconnect it to keep sending and reading replies.`;
  if (sender.state === 'error') return `${name} has a connection error${sender.lastError ? ` (${sender.lastError.replace(/_/g, ' ')})` : ''}. Reconnect it.`;
  const missing = [sender.readAccess ? null : 'read', sender.sendAccess ? null : 'send'].filter(Boolean);
  return missing.length ? `${name} is connected without ${missing.join(' and ')} access. Reconnect and allow both.` : `${name} is not ready.`;
}

/** Settings that decide when and how the sequence sends; a change after review asks for a new review. */
export function settingsFingerprint(config: GraphSequenceConfig): string {
  const s = config.settings;
  return JSON.stringify([
    config.provider, config.timezone, config.startHour, config.endHour, [...config.weekdays].sort(), config.dailyLimit, config.minGapMinutes ?? 0,
    s.stopOnReply, [...s.stopOnStatuses].sort(), s.stopOnMeeting, s.bounce, s.autoReplies,
  ]);
}

const validTimezone = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
const branchesOnReply = (graph: SequenceGraph) => graph.nodes.some((n) => n.type === 'condition' && JSON.stringify(n.config).includes('"replied"'));

/** Sending settings that would stop the sequence from working as intended. */
export function settingsProblems(config: GraphSequenceConfig, senders: SenderOption[]): string[] {
  const problems: string[] = [];
  const mailbox = mailboxProblem(senders.find((s) => s.provider === config.provider), config.provider);
  if (mailbox) problems.push(`Mailbox: ${mailbox}`);
  if (!config.timezone || !validTimezone(config.timezone)) problems.push(`Timezone "${config.timezone}" is not a valid timezone (for example Asia/Kolkata).`);
  if (!(config.endHour > config.startHour)) problems.push('Sending hours must end after they start.');
  if (!config.weekdays.length) problems.push('Choose at least one sending day.');
  if (!(config.dailyLimit >= 1 && config.dailyLimit <= 500)) problems.push('The daily limit must be between 1 and 500.');
  const gap = config.minGapMinutes ?? 0;
  if (gap < 0 || gap > 240) problems.push('The gap between emails must be 0–240 minutes.');
  else if (config.endHour > config.startHour && gap > (config.endHour - config.startHour) * 60) problems.push('The gap between emails is longer than the daily sending window, so at most one email a day can go out.');
  if (!config.settings.stopOnReply && !branchesOnReply(config.graph))
    problems.push('Nothing stops a person who replies: turn on "Stop when the prospect replies", or branch on Replied with an If / else.');
  return problems;
}

/** Variables an email uses that can be empty for a recipient and have no fallback. */
export function personalizationGaps(config: GraphSequenceConfig): string[] {
  const gaps: string[] = [];
  let index = 0;
  for (const node of config.graph.nodes) {
    if (node.type !== 'send_email') continue;
    index++;
    const c = node.config as { subject?: string; body?: string; fallbacks?: Record<string, string>; variantB?: { subject?: string; body?: string } };
    const text = `${c.subject ?? ''} ${c.body ?? ''} ${c.variantB?.subject ?? ''} ${c.variantB?.body ?? ''}`;
    const used = Array.from(new Set(Array.from(text.matchAll(/{{\s*([A-Za-z]+)\s*}}/g), (m) => m[1])));
    const uncovered = used.filter((v) => {
      if (c.fallbacks?.[v]?.trim()) return false;
      if (v === 'SenderName') return false;
      if (v === 'MeetingLink') return !config.meetingLink;
      if (v === 'EventName') return !(config.eventName?.trim() || config.event);
      if (v === 'EventDate') return !config.event;
      return true;
    });
    if (uncovered.length) gaps.push(`Email ${index}: add a fallback for ${uncovered.map((v) => `{{${v}}}`).join(', ')} (used when a recipient has no value; without one that person goes to review).`);
  }
  return gaps;
}

/** Everything that keeps the email steps from being ready to send. */
export function emailStepProblems(config: GraphSequenceConfig): string[] {
  const graph = config.graph;
  const problems: string[] = [];
  if (!graph.nodes.some((n) => n.type === 'send_email')) problems.push('Add at least one email step.');
  const validation = validateSequenceGraph(graph, { hasEvent: Boolean(config.event) });
  for (const error of validation.errors) if (!problems.includes(error.message)) problems.push(error.message);
  return [...problems, ...personalizationGaps(config)];
}

export function buildOnboarding(facts: OnboardingFacts): Onboarding {
  const t = facts.tracked;
  const anyReady = facts.senders.some((s) => s.ready);
  const open = (view: OnboardingView): OnboardingAction | null => (t ? { kind: 'open', view, sequenceId: t.id } : null);
  const noSequence = { status: 'blocked' as const, reason: 'Create a conditional sequence first.', problems: [] as string[] };
  const steps: OnboardingStep[] = [];

  // 1. Mailbox
  const brokenMailboxes = facts.senders.filter((s) => s.state && s.state !== 'not_connected' && !s.ready).map((s) => mailboxProblem(s)!);
  steps.push({
    id: 'mailbox', title: 'Connect your mailbox',
    detail: 'Gmail, Outlook or Microsoft 365 with read and send access. Read access is what detects replies and bounces.',
    ...(anyReady
      ? { status: 'done', reason: null, problems: [] }
      : { status: 'pending', reason: brokenMailboxes[0] ?? 'No mailbox is connected yet.', problems: brokenMailboxes }),
    actionLabel: anyReady ? 'Manage mailbox' : 'Connect mailbox', action: { kind: 'integrations' },
  });

  // 2. Create
  steps.push({
    id: 'create', title: 'Create a sequence', detail: 'Start from a template, an event, AI or a blank canvas. It stays a draft; nothing is sent.',
    ...(t ? { status: 'done', reason: null, problems: [] } : { status: 'pending', reason: 'You have no conditional sequence yet.', problems: [] }),
    actionLabel: 'Create sequence', action: { kind: 'create' },
  });

  // 3. Email steps
  const stepProblems = t ? emailStepProblems(t.config) : [];
  steps.push({
    id: 'steps', title: 'Configure email steps', detail: 'Every email needs a subject and message; personalization needs a fallback for empty values.',
    ...(!t ? noSequence : stepProblems.length
      ? { status: 'pending', reason: `${stepProblems.length} thing${stepProblems.length === 1 ? '' : 's'} to fix in the builder.`, problems: stepProblems }
      : { status: 'done', reason: null, problems: [] }),
    actionLabel: 'Configure email steps', action: open('builder'),
  });

  // 4. Recipients
  const live = t ? LIVE.includes(t.status) : false;
  const rejected = t ? t.recipients.rejected.filter((r) => r.count > 0).map((r) => `${r.count} skipped: ${r.reason}`) : [];
  const haveRecipients = t ? (live ? t.recipients.enrolled > 0 : t.recipients.eligible > 0) : false;
  steps.push({
    id: 'recipients', title: 'Add recipients', detail: 'Leads, contacts, event exhibitors or a CSV. Invalid, duplicate, suppressed and unsubscribed addresses are skipped.',
    ...(!t ? noSequence : haveRecipients
      ? { status: 'done', reason: null, problems: rejected }
      : { status: 'pending', reason: rejected.length ? 'None of the chosen people can be emailed.' : 'No eligible recipient has been added yet.', problems: rejected }),
    actionLabel: 'Add recipients', action: open('recipients'),
  });

  // 5. Settings
  const setProblems = t ? settingsProblems(t.config, facts.senders) : [];
  const reviewed = t?.config.onboarding?.settingsReviewed;
  const reviewedCurrent = Boolean(t && reviewed && reviewed.fingerprint === settingsFingerprint(t.config));
  steps.push({
    id: 'settings', title: 'Review sending settings', detail: 'Mailbox, timezone, days and hours, daily limit, gap between emails and stop conditions. Confirm them in Settings.',
    ...(!t ? noSequence : setProblems.length
      ? { status: 'pending', reason: 'Some settings need attention.', problems: setProblems }
      : reviewedCurrent ? { status: 'done', reason: null, problems: [] }
        : { status: 'pending', reason: reviewed ? 'Settings changed since you confirmed them.' : 'Open Settings and choose "Confirm settings".', problems: [] }),
    actionLabel: 'Review settings', action: open('settings'),
  });

  // 6. Preview + test
  const providerProblem = t ? mailboxProblem(facts.senders.find((s) => s.provider === t.config.provider), t.config.provider) : null;
  const tested = t?.config.onboarding?.testAccepted;
  steps.push({
    id: 'preview', title: 'Preview and send yourself a test', detail: 'See exactly what a recipient gets, then send a test to your own sign-in address only.',
    ...(!t ? noSequence : tested
      ? { status: 'done', reason: null, problems: [] }
      : providerProblem ? { status: 'blocked', reason: `Tests are sent from the sequence mailbox. ${providerProblem}`, problems: [] }
        : { status: 'pending', reason: 'No test email has been accepted by your mailbox provider yet.', problems: [] }),
    actionLabel: 'Preview and test', action: open('preview'),
  });

  // 7. Activate
  const activated = Boolean(t && (live || t.config.launchedAt));
  const blockers = [
    stepProblems.length ? 'email steps' : null,
    t && !haveRecipients ? 'recipients' : null,
    setProblems.length ? 'sending settings' : null,
    !facts.dispatcherEnabled ? 'scheduled sending is turned off on the server' : null,
  ].filter(Boolean) as string[];
  steps.push({
    id: 'activate', title: 'Activate the sequence', detail: 'Activation publishes a version and can send real emails to the recipients within your sending hours.',
    ...(!t ? noSequence : activated
      ? { status: 'done', reason: null, problems: [] }
      : blockers.length ? { status: 'blocked', reason: `Finish first: ${blockers.join(', ')}.`, problems: [] }
        : { status: 'pending', reason: 'Ready to activate. You will be asked to confirm.', problems: [] }),
    actionLabel: 'Activate sequence', action: open('activate'),
  });

  // 8. Monitor
  const schedulerOk = facts.scheduler.status === 'healthy';
  const reviewedActivity = Boolean(t?.config.onboarding?.activityReviewedAt);
  steps.push({
    id: 'monitor', title: 'Monitor execution and replies', detail: 'Activity shows each step as it runs: accepted emails, waits, failures, replies and completions. A reply is not required.',
    ...(!t ? noSequence : !activated
      ? { status: 'blocked', reason: 'Activate the sequence first.', problems: [] }
      : t.executed > 0 && reviewedActivity ? { status: 'done', reason: null, problems: [] }
        : t.executed > 0 ? { status: 'pending', reason: 'Steps have run. Open Activity to review them.', problems: [] }
          : !schedulerOk ? { status: 'blocked', reason: `Nothing has run yet. Scheduler: ${facts.scheduler.message}`, problems: [] }
            : { status: 'pending', reason: 'Waiting for the first step to run (within your sending days and hours).', problems: [] }),
    actionLabel: 'View activity', action: open('activity'),
  });

  const done = steps.filter((s) => s.status === 'done').length;
  return {
    steps, done, total: steps.length, percent: Math.round((done / steps.length) * 100), complete: done === steps.length,
    next: steps.find((s) => s.status !== 'done') ?? null,
    tracked: t ? { id: t.id, name: t.name, status: t.status } : null,
    candidates: facts.candidates,
  };
}

// ─── Help center ─────────────────────────────────────────────────────────────

export type HelpFacts = OnboardingFacts & {
  review: { sequenceId: string; name: string; count: number }[];
  autoPaused: { sequenceId: string; name: string; reason: string }[];
  stalled: { sequenceId: string; name: string; overdue: number }[];
  /** Failed or uncertain steps in the last 7 days, newest first. */
  failures: { sequenceId: string; name: string; message: string; at: string }[];
};

export type HelpItem = {
  id: string; problem: string; active: boolean;
  /** The real error or evidence behind `active`. */
  detail: string | null;
  fix: string;
  action: OnboardingAction | null;
};

const RATE = /rate.?limit|throttl|too many requests|\b429\b|quota/i;
const PERSONAL = /personali[sz]ation|missing (value|variable)/i;

export function helpCenter(f: HelpFacts): HelpItem[] {
  const integrations: OnboardingAction = { kind: 'integrations' };
  const open = (sequenceId: string, view: OnboardingView): OnboardingAction => ({ kind: 'open', sequenceId, view });
  const t = f.tracked;
  const anyReady = f.senders.some((s) => s.ready);
  const broken = f.senders.filter((s) => s.state === 'expired' || s.state === 'error');
  const noPermission = f.senders.filter((s) => s.connected && (!s.readAccess || !s.sendAccess));
  const rate = f.failures.find((x) => RATE.test(x.message));
  const personal = f.failures.find((x) => PERSONAL.test(x.message));
  const gaps = t ? personalizationGaps(t.config) : [];
  const settings = t ? settingsProblems(t.config, f.senders).filter((p) => !p.startsWith('Mailbox:')) : [];
  const suppressed = t?.recipients.rejected.find((r) => /suppress|unsubscrib/i.test(r.reason) && r.count > 0);
  const other = f.failures.find((x) => x !== rate && x !== personal);
  const noRead = f.senders.filter((s) => s.connected && !s.readAccess);
  return [
    { id: 'mailbox', problem: 'Mailbox disconnected or authorization expired', active: broken.length > 0 || !anyReady,
      detail: broken.map((s) => mailboxProblem(s)).join(' ') || (!anyReady ? 'No mailbox with read and send access is connected.' : null),
      fix: 'Reconnect it in Integrations → Email. A live sequence whose mailbox disconnects is paused automatically and sends nothing; resume it after reconnecting.', action: integrations },
    { id: 'permissions', problem: 'Missing mailbox permissions', active: noPermission.length > 0,
      detail: noPermission.map((s) => mailboxProblem(s)).join(' ') || null,
      fix: 'Reconnect the mailbox and allow both reading and sending mail. Read access is what detects replies and bounces.', action: integrations },
    { id: 'scheduler-off', problem: 'Scheduled sending is turned off', active: !f.dispatcherEnabled,
      detail: !f.dispatcherEnabled ? 'SEQUENCES_ENABLED is not "true" on this server.' : null,
      fix: 'Set SEQUENCES_ENABLED="true" and CRON_SECRET in the server environment and restart the app.', action: null },
    { id: 'scheduler-delayed', problem: 'Scheduler delayed or failing', active: f.dispatcherEnabled && ['never', 'delayed', 'failing'].includes(f.scheduler.status),
      detail: f.dispatcherEnabled && ['never', 'delayed', 'failing'].includes(f.scheduler.status) ? f.scheduler.message : null,
      fix: 'Emails only go out when /api/sequences/dispatch is called every minute. Locally keep "npm run dev" and "npm run cron:dispatch" running; in production use an always-on cron (see the user guide).', action: null },
    { id: 'settings', problem: 'Invalid sending settings', active: settings.length > 0,
      detail: settings.join(' ') || null,
      fix: 'Open Settings in the builder, correct the values and choose "Confirm settings".', action: t ? open(t.id, 'settings') : null },
    { id: 'review', problem: 'Recipients need review', active: f.review.length > 0,
      detail: f.review.length ? f.review.map((r) => `${r.count} in “${r.name}”`).join(', ') : null,
      fix: 'The provider did not clearly confirm a send, a value was missing, or a step kept failing. Open the person’s history, check your Sent folder, then Skip, Retry or Stop. An uncertain email is never resent automatically.', action: f.review[0] ? open(f.review[0].sequenceId, 'recipients') : null },
    { id: 'not-sending', problem: 'Active sequence not sending', active: f.autoPaused.length > 0 || f.stalled.length > 0,
      detail: [...f.autoPaused.map((p) => `“${p.name}” was paused automatically: ${p.reason}`), ...f.stalled.map((s) => `“${s.name}”: ${s.overdue} step(s) overdue.`)].join(' ') || null,
      fix: 'Check the sending days and hours in the sequence timezone, the daily limit (shared by your sequences on that mailbox) and the scheduler. A sequence paused because of its mailbox resumes only after you reconnect and press Resume.',
      action: f.autoPaused[0] ? open(f.autoPaused[0].sequenceId, 'builder') : f.stalled[0] ? open(f.stalled[0].sequenceId, 'activity') : null },
    { id: 'rate-limit', problem: 'Email provider rate limit', active: Boolean(rate),
      detail: rate ? `“${rate.name}”: ${rate.message}` : null,
      fix: 'The provider is throttling the mailbox. Retries wait 1, 5 and 30 minutes. Lower the daily limit or raise the gap between emails in Settings.', action: rate ? open(rate.sequenceId, 'settings') : null },
    { id: 'personalization', problem: 'Missing personalization values', active: gaps.length > 0 || Boolean(personal),
      detail: personal ? `“${personal.name}”: ${personal.message}` : gaps[0] ?? null,
      fix: 'Give each {{Variable}} a fallback in the email step, or fill the value on the lead or contact. A person with a missing value goes to review instead of receiving a broken email.',
      action: personal ? open(personal.sequenceId, 'activity') : t && gaps.length ? open(t.id, 'builder') : null },
    { id: 'suppressed', problem: 'Suppressed or unsubscribed recipient', active: Boolean(suppressed),
      detail: suppressed && t ? `${suppressed.count} of the people chosen for “${t.name}” are on the suppression list.` : null,
      fix: 'Suppressed addresses (unsubscribed or hard-bounced) are never emailed by any sequence in this workspace. Remove them from the recipients unless the address was suppressed by mistake.', action: t && suppressed ? open(t.id, 'recipients') : null },
    { id: 'reply', problem: 'A reply was not detected', active: noRead.length > 0,
      detail: noRead.length ? noRead.map((s) => mailboxProblem(s)).join(' ') : null,
      fix: 'Replies are matched by the sender’s address in the connected mailbox, checked before each step and for 14 days after the last one. A reply from a different address, or a mailbox without read access, is not seen.', action: integrations },
    { id: 'failures', problem: 'Recent step failures', active: Boolean(other),
      detail: other ? `“${other.name}”: ${other.message}` : null,
      fix: 'Open Activity to see each failed step and its error. Temporary errors are retried automatically; others go to review.', action: other ? open(other.sequenceId, 'activity') : null },
  ];
}
