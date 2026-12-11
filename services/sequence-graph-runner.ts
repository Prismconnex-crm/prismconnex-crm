import { prisma } from '@/lib/db/prisma';
import type { TenantContext } from '@/lib/auth/tenant';
import { hasPermission, Role } from '@/lib/rbac/authorize';
import { ActionError, StopRun, runGraph, type ActionHandlers, type ActionResult, type RunOutcome } from '@/lib/automation/interpreter';
import type { GraphNodeLike } from '@/lib/automation/graph';
import { renderTemplate } from '@/lib/automation/personalize';
import { MAX_ATTEMPTS, retryDelayMs } from '@/lib/automation/policy';
import { nextSendTime } from '@/lib/sequences/workflow';
import { startNodeOf } from '@/lib/sequences/graph';
import type { EngineLead } from '@/models/automation';
import {
  SequenceGraphSettingsSchema, TASK_NODE_TYPES, isSequenceStart,
  type SequenceGraph, type SequenceNodeConfig, type TaskConfig,
} from '@/models/sequence-graph';
import { SequenceGraphRepository as Repo, type GraphClaim, type RecipientPatch } from '@/repositories/sequence-graph.repository';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { AutomationRepository } from '@/repositories/automation.repository';
import { SequenceService } from '@/services/sequence.service';
import { GmailIntegrationService } from '@/services/gmail-integration.service';
import { OutlookIntegrationService } from '@/services/outlook-integration.service';
import { NotificationService } from '@/services/notification.service';

const FOOTER = '\n\nTo stop these follow-ups, reply and let me know.';
const TASK_RECHECK_MS = 15 * 60_000;
const TASK_PREFIX: Record<string, string> = { call_task: 'Call', linkedin_task: 'LinkedIn', internal_task: 'Follow-up' };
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
    const key = { id: recipient.id, workspaceId, enrollment: recipient.enrollment };
    const finish = (patch: RecipientPatch) => Repo.finish(claim, patch);
    const review = (note: string) => finish({ status: 'review', cursor: recipient.cursor, note });

    const tenant = await SequenceRepository.ownerTenant(sequence as never);
    if (!tenant || !hasPermission(tenant.role, Role.SALES_REP)) return review('Sequence owner no longer has permission to send');

    const pinned = recipient.version ? await Repo.version(workspaceId, sequence.id, recipient.version) : null;
    if (!pinned) return review('The published version this recipient runs is missing. Stop them and enroll again.');
    const graph: SequenceGraph = pinned.graph;
    const settings = SequenceGraphSettingsSchema.parse(pinned.settings ?? {});
    const cursor = recipient.cursor ?? startNodeOf(graph)?.id ?? null;
    if (!cursor || !graph.nodes.some((n) => n.id === cursor)) return review('This step no longer exists in the version this recipient runs. Skip it or stop the recipient.');

    let lead: EngineLead;
    if (recipient.data.kind === 'lead') {
      const fresh = await AutomationRepository.currentLead(workspaceId, recipient.data.sourceId);
      if (!fresh) return finish({ status: 'stopped', cursor: null, note: 'The lead was deleted; follow-ups stopped.' });
      if (settings.stopOnStatuses.includes(fresh.status)) return finish({ status: 'stopped', cursor: null, note: `The lead is ${fresh.status}; follow-ups stopped.` });
      lead = { ...fresh, email: recipient.data.email };
    } else {
      lead = contactLead(claim);
    }
    const facts: Record<string, string> = { ...recipient.context };
    lead = { ...lead, extra: { ...lead.extra, ...facts, EventName: lead.extra?.EventName || config.eventName } };

    // Reply status is a provider call: fetched lazily, at most once per run.
    let replied: boolean | null = null;
    const checkReply = async () => {
      if (replied !== null) return replied;
      try {
        const since = new Date(recipient.startedAt);
        replied = config.provider === 'gmail'
          ? await GmailIntegrationService.hasIncomingSince(tenant, recipient.data.email, since)
          : await OutlookIntegrationService.hasIncomingSince(tenant, config.provider, recipient.data.email, since);
      } catch {
        throw new ActionError('Could not check the mailbox for replies. No email was sent.', true);
      }
      return replied;
    };
    const graphUsesReplied = graph.nodes.some((n) => n.type === 'condition' && usesField(n.config, 'replied'));
    const stopIfReplied = async () => {
      if (await checkReply()) {
        if (settings.stopOnReply) throw new StopRun('The prospect replied; further follow-ups stopped.', 'replied');
        return true;
      }
      return false;
    };

    let senderChecked = false;
    const verifySender = async (owner: TenantContext) => {
      if (senderChecked) return;
      let sender: { id: string; accountEmail?: string | null };
      try { sender = await SequenceService.sender(owner, config.provider); } catch { throw new ActionError('Connect this mailbox in Integrations and grant both read and send access.', false); }
      if (sender.id !== config.connectionId || sender.accountEmail?.toLowerCase() !== config.senderEmail?.toLowerCase())
        throw new ActionError('The connected sender changed after launch. Duplicate this sequence to use the new account.', false);
      senderChecked = true;
    };

    const before = async (node: GraphNodeLike) => {
      if (node.type === 'condition') {
        if (!usesField(node.config, 'replied')) return;
        return { facts: { replied: String(await stopIfReplied()) } };
      }
      if (node.type !== 'send_email') return;
      if (await Repo.isSuppressed(workspaceId, recipient.data.email)) throw new StopRun('This address is on the suppression list; follow-ups stopped.', 'stopped');
      if (settings.stopOnReply || graphUsesReplied) await stopIfReplied();
      const window = nextSendTime(now, config);
      if (window.getTime() > now.getTime() + 1000) return { deferUntil: window, message: 'Outside sending hours' };
      if ((await Repo.sentToday(workspaceId, config.ownerId, config.provider)) >= config.dailyLimit)
        return { deferUntil: new Date(now.getTime() + 3_600_000), message: 'Daily sender limit reached' };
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

    const sendEmail = async (node: GraphNodeLike, ctx: { lead: EngineLead }): Promise<ActionResult> => {
      const c = node.config as SequenceNodeConfig<'send_email'>;
      const subject = renderTemplate(c.subject, ctx.lead, c.fallbacks);
      const body = renderTemplate(c.body, ctx.lead, c.fallbacks);
      const missing = Array.from(new Set([...subject.missing, ...body.missing]));
      if (missing.length) throw new ActionError(`Missing personalization: ${missing.join(', ')}. Add a fallback or fill in the field.`, false);
      if (/[\r\n\x00]/.test(subject.text) || subject.text.length > 998) throw new ActionError('The personalized subject is not valid.', false);
      await verifySender(tenant);
      try {
        await SequenceService.send(tenant, config.provider, recipient.data.email, { subject: subject.text, body: `${body.text}${FOOTER}` });
      } catch (error) {
        if ((error as { code?: string })?.code === 'rate_limited') throw new ActionError('Provider rate limit; send deferred.', true);
        throw new ActionError("Send result is uncertain. Check the sender's Sent folder. This email will not be retried automatically.", false, { mayHaveRun: true });
      }
      return { status: 'succeeded', message: 'Accepted by the email provider; delivery is not confirmed.', detail: { subject: subject.text } };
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
      const title = `${TASK_PREFIX[node.type]}: ${clean(c.title)}${note} (${recipient.data.email})`;
      const id = sequenceTaskId(recipient.id, recipient.enrollment, node.id);
      await Repo.createTask({ id, workspaceId, ownerId, title, dueAt: new Date(now.getTime() + c.dueInDays * 86_400_000), leadId: recipient.data.kind === 'lead' ? recipient.data.sourceId : null });
      return { status: 'succeeded', message: 'Task created', detail: { taskId: id } };
    };

    const handlers: ActionHandlers = { send_email: sendEmail, call_task: createTask, linkedin_task: createTask, internal_task: createTask };

    const outcome = await runGraph({
      graph, startAt: cursor, lead, completed: await Repo.completedNodes(key), approved: new Set(),
      handlers, executionId: recipient.id, simulate: false, now, isStart: isSequenceStart, before, hold, beforeAction,
    });
    await Repo.logSteps(key, outcome.steps);
    await finish(await this.patchFor(outcome, key, facts, now));
    if (outcome.status === 'stopped' && outcome.stopReason === 'replied') {
      // A failed notification must never undo the stop.
      await Promise.resolve().then(() => NotificationService.createSystem(workspaceId, config.ownerId, {
        type: 'message.new',
        eventKey: `sequence-response:${recipient.id}:${recipient.enrollment}`,
        title: 'Sequence follow-up stopped',
        description: `Incoming mail from ${recipient.data.email}. Further emails in ${sequence.name} have stopped.`,
        href: '/app/sequences',
      })).catch(() => undefined);
    }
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
