import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db/prisma';
import type { TenantContext } from '@/lib/auth/tenant';
import { ApiError, NotFoundError } from '@/lib/http/errors';
import { ActionError, type ActionContext, type ActionHandlers, type ActionResult } from '@/lib/automation/interpreter';
import { renderTemplate } from '@/lib/automation/personalize';
import { evaluateConditions } from '@/lib/automation/conditions';
import type { AutomationNode, AutomationRuleDTO, CausedBy, EngineLead, NodeConfig } from '@/models/automation';
import type { NotificationType } from '@/models/notification';
import { NotificationService } from '@/services/notification.service';
import { SequenceService } from '@/services/sequence.service';
import { WebhookService } from '@/services/webhook.service';
import { SequenceGraphService } from '@/services/sequence-graph.service';
import { SequenceGraphRepository } from '@/repositories/sequence-graph.repository';
import { LeadService } from '@/services/lead.service';
import { AutomationRepository } from '@/repositories/automation.repository';

type Ctx = { tenant: TenantContext; rule: Pick<AutomationRuleDTO, 'id' | 'workspaceId' | 'name'> & { trigger?: string }; causedBy: CausedBy };
type Of<T extends AutomationNode['type']> = Extract<AutomationNode, { type: T }>;

const DAY_MS = 86_400_000;
const would = (message: string): ActionResult => ({ status: 'succeeded', message: `Would ${message}` });

function render(text: string, lead: EngineLead, fallbacks: Record<string, string> = {}) {
  const { text: out, missing } = renderTemplate(text, lead, fallbacks);
  if (missing.length) throw new ActionError(`Missing personalization: ${missing.join(', ')}. Add a fallback value.`, false);
  return out;
}

/** Maps service errors to engine errors: a gone lead or a refused request never retries. */
async function viaLeadService<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof NotFoundError) throw new ActionError('Lead no longer exists', false);
    if (error instanceof ApiError) throw new ActionError(error.message, false);
    throw new ActionError('The lead could not be updated. It will be retried.', true);
  }
}

async function recipientFor(ctx: Ctx, lead: EngineLead, config: { recipient: 'owner' | 'user'; userId?: string }) {
  const userId = config.recipient === 'owner' ? lead.ownerId : config.userId;
  if (!userId) return null;
  return AutomationRepository.member(ctx.tenant.workspaceId, userId);
}

async function sendMail(ctx: Ctx, provider: NodeConfig<'send_email'>['provider'], to: string, message: { subject: string; body: string }) {
  try {
    await SequenceService.sender(ctx.tenant, provider);
  } catch (error) {
    throw new ActionError(error instanceof ApiError ? error.message : 'The connected mailbox could not be verified.', false);
  }
  try {
    await SequenceService.send(ctx.tenant, provider, to, message);
  } catch (error) {
    // Same policy as sequence dispatch: only an explicit rate limit is safe to retry.
    if ((error as { code?: string })?.code === 'rate_limited') throw new ActionError('Email provider rate limit; send deferred', true);
    throw new ActionError("Send result is uncertain. Check the sender's Sent folder. This email will not be retried automatically.", false, { mayHaveRun: true });
  }
}

async function suppressed(workspaceId: string, email: string) {
  const rows = await prisma.$queryRaw<{ email: string }[]>`SELECT email FROM "SequenceSuppression" WHERE "workspaceId"=${workspaceId} AND lower(email)=lower(${email})`;
  return rows.length > 0;
}

function notificationType(trigger?: string): NotificationType {
  return trigger === 'lead.created' ? 'lead.created' : trigger === 'lead.assigned' ? 'lead.assigned' : 'task.reminder';
}

export function buildActionHandlers(ctx: Ctx): ActionHandlers {
  const leads = () => new LeadService(ctx.tenant, ctx.causedBy);

  return {
    async notify(node, { lead, executionId, simulate }: ActionContext) {
      const config = (node as Of<'notify'>).config;
      const title = render(config.title, lead);
      if (simulate) return would(`notify ${config.recipient === 'owner' ? 'the lead owner' : 'a team member'}: “${title}”`);
      const recipientId = config.recipient === 'owner' ? lead.ownerId : config.userId;
      if (!recipientId) return { status: 'skipped', message: 'Lead has no owner to notify' };
      const created = await NotificationService.createSystem(ctx.tenant.workspaceId, recipientId, {
        type: notificationType(ctx.rule.trigger), eventKey: `automation:${executionId}:${node.id}`, title,
        description: config.message ? render(config.message, lead) : lead.fullName || 'Unnamed lead',
        href: `/app/leads?leadId=${encodeURIComponent(lead.id)}`,
      });
      return created
        ? { status: 'succeeded', message: 'Notification sent' }
        : { status: 'skipped', message: 'Recipient left the workspace, turned this notification off, or already has it' };
    },

    async internal_email(node, { lead, simulate }) {
      const config = (node as Of<'internal_email'>).config;
      const subject = render(config.subject, lead, config.fallbacks);
      const body = render(config.body, lead, config.fallbacks);
      if (simulate) return would(`email a team member: “${subject}”`);
      const member = await recipientFor(ctx, lead, config);
      if (!member) return { status: 'skipped', message: 'Recipient is not a member of this workspace' };
      await sendMail(ctx, config.provider, member.email, { subject, body });
      return { status: 'succeeded', message: `Internal email accepted for ${member.email}` };
    },

    async send_email(node, { lead, simulate }) {
      const config = (node as Of<'send_email'>).config;
      const subject = render(config.subject, lead, config.fallbacks);
      if (/[\r\n\x00]/.test(subject)) throw new ActionError('Invalid personalized subject', false);
      const body = render(config.body, lead, config.fallbacks);
      if (simulate) return would(`email ${lead.email ?? 'the lead (no address on file)'}: “${subject}”`);
      if (!lead.email) return { status: 'skipped', message: 'Lead has no email address' };
      if (await suppressed(ctx.tenant.workspaceId, lead.email)) return { status: 'skipped', message: 'Address is on the do-not-contact list' };
      await sendMail(ctx, config.provider, lead.email, { subject, body });
      return { status: 'succeeded', message: 'Accepted by the email provider; delivery is not confirmed.' };
    },

    async create_task(node, { lead, executionId, simulate }) {
      const config = (node as Of<'create_task'>).config;
      const title = render(config.title, lead, config.fallbacks);
      if (simulate) return would(`create task “${title}” due in ${config.dueInDays} day(s)`);
      const ownerId = config.assignee === 'owner' ? lead.ownerId : config.userId ?? null;
      const dueAt = new Date(Date.now() + config.dueInDays * DAY_MS);
      // Deterministic id: a retried step finds its own task instead of creating another.
      const count = await prisma.$executeRaw`INSERT INTO "Task" (id,"workspaceId","ownerId",title,"dueAt",completed,"leadId",source)
        VALUES (${`auto_${executionId}_${node.id}`},${ctx.tenant.workspaceId},${ownerId},${title},${dueAt},false,${lead.id},${'automation'})
        ON CONFLICT (id) DO NOTHING`;
      return { status: 'succeeded', message: count ? `Task created: ${title}` : 'Task was already created' };
    },

    async assign_lead(node, { lead, simulate }) {
      const config = (node as Of<'assign_lead'>).config;
      if (simulate) return would(config.mode === 'round_robin' ? 'assign the lead to the next sales rep in rotation' : 'assign the lead to the chosen member');
      const ownerId = config.mode === 'user'
        ? config.userId
        : await AutomationRepository.advanceRoundRobin(ctx.tenant.workspaceId, ctx.rule.id, await AutomationRepository.assignableMembers(ctx.tenant.workspaceId));
      if (!ownerId) return { status: 'skipped', message: 'No sales rep is available to assign' };
      if (ownerId === lead.ownerId) return { status: 'skipped', message: 'Lead already has this owner' };
      await viaLeadService(() => leads().update(lead.id, { ownerId }));
      return { status: 'succeeded', message: 'Lead assigned', leadPatch: { ownerId } };
    },

    async change_status(node, { lead, simulate }) {
      const { status } = (node as Of<'change_status'>).config;
      if (simulate) return { ...would(`change status from ${lead.status} to ${status}`), leadPatch: { status } };
      if (lead.status === status) return { status: 'skipped', message: `Lead is already ${status}` };
      await viaLeadService(() => leads().update(lead.id, { status }));
      return { status: 'succeeded', message: `Status changed to ${status}`, leadPatch: { status } };
    },

    async update_lead(node, { lead, simulate }) {
      const { followUpInDays, ...fields } = (node as Of<'update_lead'>).config.fields;
      const data = { ...fields, ...(followUpInDays !== undefined ? { nextFollowUpAt: new Date(Date.now() + followUpInDays * DAY_MS) } : {}) };
      if (simulate) return would(`update ${Object.keys(data).join(', ') || 'nothing'}`);
      if (!Object.keys(data).length) return { status: 'skipped', message: 'No fields to update' };
      await viaLeadService(() => leads().update(lead.id, data));
      return { status: 'succeeded', message: `Updated ${Object.keys(data).join(', ')}` };
    },

    async score_lead(node, { lead, simulate }) {
      const config = (node as Of<'score_lead'>).config;
      const now = new Date();
      const raw = config.rules.reduce((sum, r) => sum + (evaluateConditions(r.conditions, lead, now) ? r.points : 0), config.base);
      const score = Math.max(0, Math.min(100, raw));
      if (simulate) return { ...would(`set the lead score to ${score} (now ${lead.score})`), leadPatch: { score } };
      if (score === lead.score) return { status: 'skipped', message: `Score unchanged at ${score}` };
      await viaLeadService(() => leads().update(lead.id, { score }));
      return { status: 'succeeded', message: `Score set to ${score}`, detail: { previous: lead.score, score }, leadPatch: { score } };
    },

    async create_deal(node, { lead, simulate }) {
      const config = (node as Of<'create_deal'>).config;
      const dealName = render(config.dealName, lead, config.fallbacks);
      if (simulate) return would(`create deal “${dealName}” worth ${config.amount}`);
      try {
        const deal = await leads().convertToDeal(lead.id, { dealName, amount: config.amount });
        return { status: 'succeeded', message: `Deal created: ${dealName}`, detail: { dealId: (deal as { id: string }).id } };
      } catch (error) {
        if (error instanceof ApiError && /already converted/i.test(error.message)) return { status: 'skipped', message: 'Lead is already converted to a deal' };
        return viaLeadService(() => Promise.reject(error));
      }
    },

    async webhook(node, { lead, executionId, simulate }) {
      const { endpointId } = (node as Of<'webhook'>).config;
      if (simulate) return would('call the selected webhook');
      const result = await new WebhookService(ctx.tenant).sendToEndpoint(endpointId, 'automation.action', {
        ruleId: ctx.rule.id, ruleName: ctx.rule.name, executionId, stepId: node.id, deliveryKey: randomUUID(),
        lead: { id: lead.id, status: lead.status, score: lead.score, ownerId: lead.ownerId },
      }).catch((error: unknown) => {
        if (error instanceof NotFoundError) throw new ActionError('Webhook endpoint no longer exists', false);
        throw new ActionError('Webhook could not be called', true);
      });
      if (result.status !== 'SUCCEEDED') throw new ActionError(`Webhook failed: ${result.errorMessage ?? 'no response'}`, true);
      return { status: 'succeeded', message: 'Webhook delivered' };
    },

    enroll_sequence: async (node, { lead, simulate }) => {
      const { sequenceId } = node.config as NodeConfig<'enroll_sequence'>;
      if (simulate) return would(`enroll ${lead.email ?? 'the lead (no address on file)'} in the selected sequence`);
      try {
        const result = await SequenceGraphService.enrollLead(ctx.tenant.workspaceId, sequenceId, lead);
        if (result.added) return { status: 'succeeded', message: 'Enrolled in sequence' };
        return { status: 'skipped', message: `Not enrolled: ${result.skipped[0]?.reason ?? 'already enrolled'}` };
      } catch (error) {
        if (error instanceof NotFoundError) throw new ActionError('The sequence no longer exists', false);
        if ((error as { statusCode?: number }).statusCode === 409) return { status: 'skipped', message: 'Not enrolled: the sequence is not active' };
        throw new ActionError('Could not enroll the lead', true);
      }
    },

    remove_from_sequence: async (node, { lead, simulate }) => {
      const { sequenceId } = node.config as NodeConfig<'remove_from_sequence'>;
      if (simulate) return would('remove the lead from the selected sequence');
      if (!lead.email?.trim()) return { status: 'skipped', message: 'The lead has no email address' };
      const stopped = await SequenceGraphRepository.stopByEmail(ctx.tenant.workspaceId, sequenceId, lead.email, `Removed by automation ${ctx.rule.name}`);
      return stopped ? { status: 'succeeded', message: 'Removed from sequence' } : { status: 'skipped', message: 'The lead was not active in that sequence' };
    },
  };
}
