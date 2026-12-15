import { prisma } from '@/lib/db/prisma';
import type { TenantContext } from '@/lib/auth/tenant';
import { hasPermission, Role } from '@/lib/rbac/authorize';
import { ActionError, StopRun, runGraph, type ActionHandlers, type ActionResult, type RunOutcome } from '@/lib/automation/interpreter';
import type { GraphNodeLike } from '@/lib/automation/graph';
import { renderTemplate } from '@/lib/automation/personalize';
import { MAX_ATTEMPTS, retryDelayMs } from '@/lib/automation/policy';
import { CalendarIntegrationError } from '@/lib/integrations/calendar/oauth';
import { nextSendTime } from '@/lib/sequences/workflow';
import { isEventDelay, startNodeOf } from '@/lib/sequences/graph';
import { composeEmail } from '@/lib/sequences/email-format';
import { classifyIncoming, countsAsReply, eventTouchTime, variantFor, type ReplySignal } from '@/lib/sequences/signals';
import { unsubscribeConfigured, unsubscribeUrl } from '@/lib/sequences/unsubscribe';
import type { EngineLead } from '@/models/automation';
import {
  SequenceGraphSettingsSchema, TASK_NODE_TYPES, isSequenceStart,
  type GraphSequenceConfig, type SequenceGraph, type SequenceGraphSettings, type SequenceNodeConfig, type TaskConfig,
} from '@/models/sequence-graph';
import { SequenceGraphRepository as Repo, type GraphClaim, type RecipientPatch } from '@/repositories/sequence-graph.repository';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { AutomationRepository } from '@/repositories/automation.repository';
import { SequenceService } from '@/services/sequence.service';
import { GmailIntegrationService } from '@/services/gmail-integration.service';
import { OutlookIntegrationService } from '@/services/outlook-integration.service';
import { NotificationService } from '@/services/notification.service';
import { emitSequenceEvent } from '@/services/sequence-events';

const TASK_RECHECK_MS = 15 * 60_000;
const MAILBOX_RECHECK_MS = 15 * 60_000;
const TASK_PREFIX: Record<string, string> = {
  manual_email_task: 'Email', call_task: 'Call', linkedin_task: 'LinkedIn', meeting_task: 'Meeting', internal_task: 'Follow-up',
};
/** Steps that reach the prospect; stop rules are checked before each of them. */
const OUTREACH = new Set(['send_email', 'manual_email_task', 'call_task', 'linkedin_task', 'meeting_task']);
const SIGNAL_FIELDS = ['replied', 'autoReplied', 'bounced', 'meetingBooked'] as const;
/** Provider errors that prove the request was refused before anything was sent. */
const MAILBOX_CODES = new Set(['token_expired', 'permission_denied', 'not_connected', 'account_mismatch', 'missing_scope']);
const isTask = (type: string) => (TASK_NODE_TYPES as readonly string[]).includes(type);
const usesField = (config: unknown, field: string) => JSON.stringify(config ?? {}).includes(`"field":"${field}"`);

export function sequenceTaskId(recipientId: string, enrollment: number, nodeId: string) {
  return `seq_${recipientId}_${enrollment}_${nodeId}`;
}

/** A contact has no CRM lead: run on the snapshot, lead-only conditions see empty values. */
function contactLead(claim: GraphClaim): EngineLead {
  const { data } = claim.recipient;
  return {
    id: data.sourceId, workspaceId: claim.sequence.workspaceId, fullName: data.firstName || null, email: data.email, phone: null,
    jobTitle: null, companyName: data.companyName || null, country: null, ownerId: claim.sequence.config.ownerId, ownerName: null,
    status: '', source: '', score: 0, nextFollowUpAt: null, updatedAt: claim.recipient.startedAt,
  };
}

/** Facts every step can use: the event, the sender and the meeting link. */
export function sequenceFacts(config: GraphSequenceConfig, ownerName: string | null): Record<string, string> {
  const facts: Record<string, string> = {};
  const eventName = config.event?.name || config.eventName;
  if (eventName) facts.EventName = eventName;
  if (config.event?.date) {
    const [y, m, d] = config.event.date.split('-').map(Number);
    facts.EventDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
  }
  const sender = config.senderName?.trim() || ownerName?.trim();
  if (sender) facts.SenderName = sender;
  if (config.meetingLink) facts.MeetingLink = config.meetingLink;
  return facts;
}

/** Event-relative waits read the event date at run time, so a moved event moves every pending wait. */
export function eventDelayResolver(config: GraphSequenceConfig) {
  return (node: GraphNodeLike, now: Date): Date | null => {
    if (node.type !== 'delay' || !isEventDelay(node.config)) return null;
    // Without an event date the step cannot be placed; recheck daily rather than guess.
    if (!config.event?.date) return new Date(now.getTime() + 86_400_000);
    return eventTouchTime(config.event.date, node.config.offsetDays, node.config.hour, config.timezone);
  };
}

/** Runs claimed graph-sequence recipients through the shared engine interpreter. */
export class SequenceGraphRunner {
  /** Claims and runs one due recipient; false when nothing is due. */
  static async dispatchOne(): Promise<boolean> {
    const claim = await Repo.claim();
    if (!claim) return false;
    try {
      await this.run(claim);
    } catch (error) {
      console.warn('[sequences] graph recipient run failed', error instanceof Error ? error.name : 'Error');
      await Repo.finish(claim, { status: 'active', cursor: claim.recipient.cursor, nextAt: new Date(Date.now() + 5 * 60_000), note: 'Temporary problem; this step will be tried again shortly.' }).catch(() => undefined);
    }
    return true;
  }

  static async run(claim: GraphClaim, now = new Date()): Promise<void> {
    const { sequence, recipient } = claim;
    const config = sequence.config;
    const workspaceId = sequence.workspaceId;
    const email = recipient.data.email;
    const key = { id: recipient.id, workspaceId, enrollment: recipient.enrollment };
    const finish = (patch: RecipientPatch) => Repo.finish(claim, patch);
    const review = (note: string) => finish({ status: 'review', cursor: recipient.cursor, note });

    const tenant = await SequenceRepository.ownerTenant(sequence as never);
    if (!tenant || !hasPermission(tenant.role, Role.SALES_REP)) return review('Sequence owner no longer has permission to send');

    const pinned = recipient.version ? await Repo.version(workspaceId, sequence.id, recipient.version) : null;
    if (!pinned) return review('The published version this recipient runs is missing. Stop them and enroll again.');
    const graph: SequenceGraph = pinned.graph;
    const settings: SequenceGraphSettings = SequenceGraphSettingsSchema.parse(pinned.settings ?? {});
    const cursor = recipient.cursor ?? startNodeOf(graph)?.id ?? null;
    if (!cursor || !graph.nodes.some((n) => n.id === cursor)) return review('This step no longer exists in the version this recipient runs. Skip it or stop the recipient.');

    // The mailbox is the sequence's, not the recipient's: if it is gone, pause the
    // whole sequence once instead of failing every recipient in turn.
    const mailboxIssue = await this.mailboxIssue(tenant, config);
    if (mailboxIssue) {
      await this.pauseForMailbox(sequence.id, workspaceId, config, sequence.name, mailboxIssue);
      return finish({ status: 'active', cursor, nextAt: new Date(now.getTime() + MAILBOX_RECHECK_MS), note: mailboxIssue });
    }

    let lead: EngineLead;
    if (recipient.data.kind === 'lead') {
      const fresh = await AutomationRepository.currentLead(workspaceId, recipient.data.sourceId);
      if (!fresh) return finish({ status: 'stopped', cursor: null, note: 'The lead was deleted; follow-ups stopped.' });
      if (settings.stopOnStatuses.includes(fresh.status)) return finish({ status: 'stopped', cursor: null, note: `The lead is ${fresh.status}; follow-ups stopped.`, context: { ...recipient.context, outcome: 'lead_status' } });
      lead = { ...fresh, email };
    } else {
      lead = contactLead(claim);
    }
    const facts: Record<string, string> = { ...recipient.context };
    lead = { ...lead, extra: { ...sequenceFacts(config, lead.ownerName), ...lead.extra, ...facts } };

    const completed = await Repo.completedNodes(key);
    const emailedBefore = graph.nodes.some((n) => n.type === 'send_email' && completed.has(n.id));

    // ─── Signals: each read at most once per run, and only when a step needs it ──
    const since = new Date(recipient.startedAt);
    let reply: ReplySignal | null = null;
    const readReply = async () => {
      if (reply) return reply;
      try {
        const messages = config.provider === 'gmail'
          ? await GmailIntegrationService.incomingSince(tenant, email, since)
          : await OutlookIntegrationService.incomingSince(tenant, config.provider, email, since);
        reply = classifyIncoming(messages);
      } catch {
        throw new ActionError('Could not check the mailbox for replies. Nothing was sent.', true);
      }
      return reply;
    };
    let bounced: boolean | null | undefined;
    /** A non-delivery report for this address in the sender's mailbox (Gmail: mailer-daemon; Outlook: NDR search). */
    const readBounce = async () => {
      if (bounced !== undefined) return bounced;
      if (!emailedBefore && !facts.sent) return (bounced = false);
      try {
        bounced = config.provider === 'gmail'
          ? await GmailIntegrationService.bouncedSince(tenant, email, since)
          : await OutlookIntegrationService.bouncedSince(tenant, config.provider, email, since);
      }
      catch { throw new ActionError('Could not check the mailbox for bounces. Nothing was sent.', true); }
      return bounced;
    };
    let meeting: boolean | undefined;
    const readMeeting = async () => (meeting ??= await Repo.meetingSince(workspaceId, email, since));

    const graphUses = (field: string) => graph.nodes.some((n) => n.type === 'condition' && usesField(n.config, field));
    const noteFact = (name: string, value: boolean) => { facts[name] = String(value); };

    /** Exit conditions checked before every outreach step. */
    const applyStopRules = async (node: GraphNodeLike) => {
      if (await Repo.isSuppressed(workspaceId, email)) throw new StopRun('This address is on the suppression list; follow-ups stopped.', 'suppressed');
      if (settings.stopOnMeeting && await readMeeting()) {
        noteFact('meetingBooked', true);
        throw new StopRun('A meeting with this person is on the calendar; follow-ups stopped.', 'meeting_booked');
      }
      if (node.type === 'send_email' && await readBounce()) {
        noteFact('bounced', true);
        if (settings.bounce === 'suppress') await Repo.suppress(workspaceId, email, 'Hard bounce detected; address suppressed');
        throw new StopRun('An earlier email bounced; follow-ups stopped.', 'bounced');
      }
      if (settings.stopOnReply || graphUses('replied')) {
        const signal = await readReply();
        noteFact('autoReplied', signal.autoReplyOnly);
        if (countsAsReply(signal, settings.autoReplies)) {
          noteFact('replied', true);
          if (settings.stopOnReply) throw new StopRun('The prospect replied; further follow-ups stopped.', 'replied');
        }
      }
    };

    const before = async (node: GraphNodeLike) => {
      if (node.type === 'condition') {
        const out: Record<string, string> = {};
        for (const field of SIGNAL_FIELDS) {
          if (!usesField(node.config, field)) continue;
          if (field === 'replied' || field === 'autoReplied') {
            const signal = await readReply();
            out.autoReplied = String(signal.autoReplyOnly);
            out.replied = String(countsAsReply(signal, settings.autoReplies));
            if (out.replied === 'true' && settings.stopOnReply) throw new StopRun('The prospect replied; further follow-ups stopped.', 'replied');
          } else if (field === 'bounced') {
            out.bounced = String((await readBounce()) === true);
          } else {
            out.meetingBooked = String(await readMeeting());
          }
        }
        Object.assign(facts, out);
        return { facts: out };
      }
      if (!OUTREACH.has(node.type)) return;
      await applyStopRules(node);
      if (node.type !== 'send_email') return { facts: { ...facts } };
      const window = nextSendTime(now, config);
      if (window.getTime() > now.getTime() + 1000) return { deferUntil: window, message: 'Outside sending hours' };
      if ((await Repo.sentToday(workspaceId, config.ownerId, config.provider)) >= config.dailyLimit)
        return { deferUntil: new Date(now.getTime() + 3_600_000), message: 'Daily sender limit reached' };
      const gap = config.minGapMinutes ?? 0;
      if (gap > 0) {
        const last = await Repo.lastSendAt(workspaceId, sequence.id);
        if (last && last.getTime() + gap * 60_000 > now.getTime())
          return { deferUntil: new Date(last.getTime() + gap * 60_000), message: `Spacing emails ${gap} minutes apart` };
      }
      return { facts: { ...facts } };
    };

    const hold = async (node: GraphNodeLike) => {
      if (!isTask(node.type) || !(node.config as TaskConfig).waitForCompletion) return;
      const task = await Repo.task(workspaceId, sequenceTaskId(recipient.id, recipient.enrollment, node.id));
      const outcome = (value: string) => { facts.lastTask = value; return { facts: { lastTask: value } }; };
      if (!task) return outcome('deleted');
      if (task.completed) return outcome('completed');
      const due = task.dueAt ? new Date(task.dueAt) : null;
      if (due && due.getTime() <= now.getTime()) return outcome('overdue');
      const recheck = new Date(now.getTime() + TASK_RECHECK_MS);
      return { until: due && due < recheck ? due : recheck, message: 'Waiting for the task to be completed' };
    };

    const beforeAction = async (node: { id: string; type: string }) => {
      const claimed = await Repo.claimStep(key, node);
      if (claimed === 'claimed') return true;
      if (claimed === 'done') return false;
      // Interrupted mid-step: a send may have gone out; a task insert is idempotent.
      if (node.type === 'send_email') throw new ActionError("A worker stopped while sending this email. Check the Sent folder; it will not be sent again automatically.", false, { mayHaveRun: true });
      return true;
    };

    let mailboxFailure: string | null = null;
    const sendEmail = async (node: GraphNodeLike, ctx: { lead: EngineLead }): Promise<ActionResult> => {
      const c = node.config as SequenceNodeConfig<'send_email'>;
      const variant = c.variantB ? variantFor(recipient.id, recipient.enrollment, node.id) : 'A';
      const source = variant === 'B' && c.variantB ? c.variantB : c;
      const subject = renderTemplate(source.subject, ctx.lead, c.fallbacks);
      const body = renderTemplate(source.body, ctx.lead, c.fallbacks);
      const missing = Array.from(new Set([...subject.missing, ...body.missing]));
      if (missing.length) throw new ActionError(`Missing personalization: ${missing.join(', ')}. Add a fallback or fill in the field.`, false);
      if (/[\r\n\x00]/.test(subject.text) || subject.text.length > 998) throw new ActionError('The personalized subject is not valid.', false);
      const link = settings.unsubscribeLink && unsubscribeConfigured() ? unsubscribeUrl(workspaceId, email) : null;
      const message = composeEmail(body.text, link);
      try {
        if (config.provider === 'gmail') {
          await GmailIntegrationService.sendRichMessage(tenant, {
            to: email, subject: subject.text, text: message.text, html: message.html,
            fromName: config.senderName || undefined, replyTo: config.replyTo || undefined, listUnsubscribe: link ?? undefined,
          });
        } else {
          await OutlookIntegrationService.sendRichMessage(tenant, config.provider, { to: email, subject: subject.text, html: message.html, replyTo: config.replyTo || undefined });
        }
      } catch (error) {
        const code = error instanceof CalendarIntegrationError ? error.code : (error as { code?: string })?.code;
        if (code === 'rate_limited') throw new ActionError('Provider rate limit; send deferred.', true);
        // The provider refused the request outright (auth, scope, bad input): nothing was sent.
        if (code && MAILBOX_CODES.has(code)) {
          mailboxFailure = 'The sending mailbox needs to be reconnected in Integrations. The sequence was paused; nothing was sent.';
          throw new ActionError(mailboxFailure, true);
        }
        if (code === 'invalid_request') throw new ActionError('The email provider rejected this message as invalid. Nothing was sent.', false);
        throw new ActionError("Send result is uncertain. Check the sender's Sent folder. This email will not be retried automatically.", false, { mayHaveRun: true });
      }
      facts.sent = String(Number(facts.sent ?? 0) + 1);
      return { status: 'succeeded', message: 'Accepted by the email provider; delivery is not confirmed.', detail: { subject: subject.text, variant } };
    };

    const createTask = async (node: GraphNodeLike, ctx: { lead: EngineLead }): Promise<ActionResult> => {
      const c = node.config as TaskConfig;
      let ownerId = config.ownerId;
      if (c.assignee === 'user' && c.userId) {
        const member = await prisma.membership.findFirst({ where: { workspaceId, userId: c.userId }, select: { userId: true } });
        if (!member) throw new ActionError('The assigned team member is no longer in this workspace.', false);
        ownerId = c.userId;
      }
      const clean = (text: string) => renderTemplate(text, ctx.lead, c.fallbacks).text.replace(/{{\s*[A-Za-z]+\s*}}/g, '').replace(/\s{2,}/g, ' ').trim();
      const note = c.note ? ` — ${clean(c.note)}` : '';
      const title = `${TASK_PREFIX[node.type]}: ${clean(c.title)}${note} (${email})`;
      const id = sequenceTaskId(recipient.id, recipient.enrollment, node.id);
      await Repo.createTask({ id, workspaceId, ownerId, title, dueAt: new Date(now.getTime() + c.dueInDays * 86_400_000), leadId: recipient.data.kind === 'lead' ? recipient.data.sourceId : null });
      return { status: 'succeeded', message: 'Task created', detail: { taskId: id } };
    };

    const notify = async (node: GraphNodeLike, ctx: { lead: EngineLead }): Promise<ActionResult> => {
      const c = node.config as SequenceNodeConfig<'notify'>;
      let userId = config.ownerId;
      if (c.recipient === 'user' && c.userId) {
        const member = await prisma.membership.findFirst({ where: { workspaceId, userId: c.userId }, select: { userId: true } });
        if (!member) throw new ActionError('The team member to notify is no longer in this workspace.', false);
        userId = c.userId;
      }
      const text = renderTemplate(c.message, ctx.lead, c.fallbacks).text.replace(/{{\s*[A-Za-z]+\s*}}/g, '').replace(/\s{2,}/g, ' ').trim();
      const created = await NotificationService.createSystem(workspaceId, userId, {
        type: 'message.new', eventKey: `sequence-notify:${recipient.id}:${recipient.enrollment}:${node.id}`,
        title: sequence.name.slice(0, 180), description: `${text} (${email})`.slice(0, 500), href: '/app/sequences',
      });
      return { status: created ? 'succeeded' : 'skipped', message: created ? 'Notification sent' : 'The recipient has turned these notifications off' };
    };

    // Waiting on an event-relative step: the event date may have moved since the wait was
    // scheduled, so re-time it from the current date before continuing.
    const waitedOn = facts.eventWait ? graph.nodes.find((n) => n.id === facts.eventWait) : undefined;
    if (waitedOn && isEventDelay(waitedOn.config)) {
      const target = config.event?.date ? eventTouchTime(config.event.date, waitedOn.config.offsetDays, waitedOn.config.hour, config.timezone) : null;
      if (!target) return finish({ status: 'active', cursor, nextAt: new Date(now.getTime() + 86_400_000), note: 'Waiting for the event date to be set in Settings.', context: facts });
      if (target.getTime() > now.getTime() + 60_000) return finish({ status: 'active', cursor, nextAt: target, note: `Event date changed; waiting until ${target.toISOString()}.`, context: facts });
    }

    const handlers: ActionHandlers = {
      send_email: sendEmail, notify,
      manual_email_task: createTask, call_task: createTask, linkedin_task: createTask, meeting_task: createTask, internal_task: createTask,
    };

    const outcome = await runGraph({
      graph, startAt: cursor, lead, completed, approved: new Set(),
      handlers, executionId: recipient.id, simulate: false, now, isStart: isSequenceStart, before, hold, beforeAction,
      delayUntil: eventDelayResolver(config),
    });
    await Repo.logSteps(key, outcome.steps);

    if (mailboxFailure && outcome.status === 'failed') {
      await this.pauseForMailbox(sequence.id, workspaceId, config, sequence.name, mailboxFailure);
      return finish({ status: 'active', cursor: outcome.cursor, nextAt: new Date(now.getTime() + MAILBOX_RECHECK_MS), note: mailboxFailure, context: facts });
    }

    // Remember an event-relative wait so a later date change can re-time it (see above).
    const lastStep = outcome.steps.at(-1);
    const waitingNode = outcome.status === 'waiting' && lastStep?.status === 'waiting' && lastStep.nodeType === 'delay' ? graph.nodes.find((n) => n.id === lastStep.nodeId) : undefined;
    if (waitingNode && isEventDelay(waitingNode.config)) facts.eventWait = waitingNode.id;
    else if (outcome.status !== 'waiting' || outcome.cursor !== cursor) delete facts.eventWait;

    if (outcome.status === 'stopped' && outcome.stopReason && outcome.stopReason !== 'stopped') facts.outcome = outcome.stopReason;
    if (outcome.status === 'succeeded') facts.outcome = 'completed';
    const patch = await this.patchFor(outcome, key, facts, now);
    await finish(patch);
    await this.afterRun({ workspaceId, sequenceId: sequence.id, sequenceName: sequence.name, ownerId: config.ownerId, recipientId: recipient.id, enrollment: recipient.enrollment, email, lead, kind: recipient.data.kind, settings, patch, stopReason: outcome.stopReason });
  }

  /**
   * Reply watch for people who already finished the flow: a reply to the last
   * email would otherwise never be recorded (replies are read lazily, before
   * the next step, and a finished recipient has none). Read-only: it never
   * sends. Counts human replies only; an out-of-office after the end is not one.
   * Returns false when nobody is due.
   */
  static async watchOne(): Promise<boolean> {
    const claim = await Repo.claimReplyWatch();
    if (!claim) return false;
    const { sequence, recipient } = claim;
    const config = sequence.config;
    const workspaceId = sequence.workspaceId;
    const email = recipient.data.email;
    try {
      const tenant = await SequenceRepository.ownerTenant(sequence as never);
      if (!tenant || !hasPermission(tenant.role, Role.SALES_REP)) return true;
      if (await this.mailboxIssue(tenant, config)) return true;
      const messages = config.provider === 'gmail'
        ? await GmailIntegrationService.incomingSince(tenant, email, new Date(recipient.startedAt))
        : await OutlookIntegrationService.incomingSince(tenant, config.provider, email, new Date(recipient.startedAt));
      if (!classifyIncoming(messages).replied) return true;
      const key = { id: recipient.id, workspaceId, enrollment: recipient.enrollment };
      const context = { ...recipient.context, replied: 'true', outcome: 'replied', repliedAfterCompletion: 'true' };
      const note = 'Replied after the sequence finished.';
      if (!(await Repo.markRepliedAfterCompletion(key, note, context))) return true;
      const pinned = recipient.version ? await Repo.version(workspaceId, sequence.id, recipient.version) : null;
      const settings = SequenceGraphSettingsSchema.parse(pinned?.settings ?? {});
      let lead: EngineLead = contactLead(claim);
      if (recipient.data.kind === 'lead') {
        const fresh = await AutomationRepository.currentLead(workspaceId, recipient.data.sourceId).catch(() => null);
        if (fresh) lead = { ...fresh, email };
      }
      await this.afterRun({
        workspaceId, sequenceId: sequence.id, sequenceName: sequence.name, ownerId: config.ownerId, recipientId: recipient.id,
        enrollment: recipient.enrollment, email, lead, kind: recipient.data.kind, settings,
        patch: { status: 'replied', cursor: null, note, context },
      });
    } catch (error) {
      // The claim already moved the next check out; a mailbox hiccup just waits for it.
      console.warn('[sequences] reply watch failed', error instanceof Error ? error.name : 'Error');
    }
    return true;
  }

  /** Null when the mailbox pinned at launch is still connected with read and send access. */
  static async mailboxIssue(tenant: TenantContext, config: GraphSequenceConfig): Promise<string | null> {
    let sender: { id: string; accountEmail?: string | null };
    try { sender = await SequenceService.sender(tenant, config.provider); }
    catch { return 'The sending mailbox is disconnected or lost read/send access. Reconnect it in Integrations, then resume the sequence.'; }
    if (sender.id !== config.connectionId || sender.accountEmail?.toLowerCase() !== config.senderEmail?.toLowerCase())
      return 'The connected mailbox changed after launch. Duplicate this sequence to send from the new account.';
    return null;
  }

  private static async pauseForMailbox(sequenceId: string, workspaceId: string, config: GraphSequenceConfig, name: string, reason: string) {
    const paused = await Repo.pauseForSystem(workspaceId, sequenceId, reason).catch(() => false);
    if (!paused) return;
    await Promise.resolve().then(() => NotificationService.createSystem(workspaceId, config.ownerId, {
      type: 'message.new', eventKey: `sequence-paused:${sequenceId}:${new Date().toISOString().slice(0, 13)}`,
      title: `${name.slice(0, 150)} was paused`, description: reason, href: '/app/sequences',
    })).catch(() => undefined);
  }

  /** Notifications and Automation events after a recipient's state is saved; never undoes the run. */
  private static async afterRun(input: {
    workspaceId: string; sequenceId: string; sequenceName: string; ownerId: string; recipientId: string; enrollment: number;
    email: string; lead: EngineLead; kind: string; settings: SequenceGraphSettings; patch: RecipientPatch; stopReason?: string;
  }) {
    const { workspaceId, ownerId, recipientId, enrollment, email, sequenceName, settings, patch } = input;
    const notifyOwner = (eventKey: string, title: string, description: string) =>
      Promise.resolve().then(() => NotificationService.createSystem(workspaceId, ownerId, { type: 'message.new', eventKey, title, description, href: '/app/sequences' })).catch(() => undefined);
    if (patch.status === 'replied' && settings.notifyOnReply)
      await notifyOwner(`sequence-response:${recipientId}:${enrollment}`, 'Sequence follow-up stopped', `Incoming mail from ${email}. Further emails in ${sequenceName} have stopped.`);
    if (patch.status === 'review' && settings.notifyOnReview)
      await notifyOwner(`sequence-review:${recipientId}:${enrollment}:${patch.cursor ?? ''}`, 'A sequence step needs review', `${email} in ${sequenceName}: ${patch.note ?? 'Step failed'}`);
    if (input.kind !== 'lead') return;
    const trigger = patch.status === 'replied' ? 'sequence.replied'
      : input.stopReason === 'meeting_booked' ? 'sequence.meeting_booked'
        : patch.status === 'completed' ? 'sequence.completed' : null;
    if (trigger) await emitSequenceEvent({ workspaceId, trigger, lead: input.lead, sequenceId: input.sequenceId, recipientId, enrollment }).catch(() => undefined);
  }

  private static async patchFor(outcome: RunOutcome, key: { id: string; workspaceId: string; enrollment: number }, context: Record<string, string>, now: Date): Promise<RecipientPatch> {
    const last = outcome.steps.at(-1)?.message ?? null;
    switch (outcome.status) {
      case 'succeeded': return { status: 'completed', cursor: null, note: 'Sequence finished', context };
      case 'stopped': return { status: outcome.stopReason === 'replied' ? 'replied' : 'stopped', cursor: null, note: outcome.error ?? 'Stopped by the workflow', context };
      case 'waiting':
      case 'awaiting_approval': return { status: 'active', cursor: outcome.cursor, nextAt: outcome.resumeAt, note: last, context };
      case 'failed': {
        if (outcome.retryable && outcome.cursor) {
          const attempts = await Repo.attempts(key, outcome.cursor);
          if (attempts < MAX_ATTEMPTS) return { status: 'active', cursor: outcome.cursor, nextAt: new Date(now.getTime() + retryDelayMs(attempts)), note: `${outcome.error} Retrying (attempt ${attempts + 1} of ${MAX_ATTEMPTS}).`, context };
        }
        return { status: 'review', cursor: outcome.cursor, note: outcome.error ?? 'Step failed', context };
      }
    }
  }
}
