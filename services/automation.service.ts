import type { TenantContext } from '@/lib/auth/tenant';
import { authorize, Role } from '@/lib/rbac/authorize';
import { AutomationInputSchema, AutomationUpdateSchema, type AutomationLead, type AutomationRun, type AutomationTrigger } from '@/models/automation';
import { AutomationRepository as Repo } from '@/repositories/automation.repository';
import { NotificationRepository } from '@/repositories/notification.repository';
import { broadcastNotification } from '@/lib/notifications/realtime';
import { automationSchemaMissing, eventKey, matchesRule, previewNotification } from '@/lib/automation/rules';

export class AutomationService {
  static async overview(tenant: TenantContext) {
    authorize(tenant, Role.VIEWER);
    const [rules, runs, stats] = await Promise.all([Repo.list(tenant.workspaceId), Repo.history(tenant.workspaceId), Repo.stats(tenant.workspaceId)]);
    return { rules, runs, stats: { ...stats, active: rules.filter(r => r.status === 'active').length }, canManage: tenant.role === Role.ADMIN };
  }
  static async save(tenant: TenantContext, input: unknown, id?: string) {
    authorize(tenant, Role.ADMIN);
    if (id) {
      const { expectedRevision, ...data } = AutomationUpdateSchema.parse(input);
      return Repo.save(tenant.workspaceId, data, id, expectedRevision);
    }
    return Repo.save(tenant.workspaceId, AutomationInputSchema.parse(input), id);
  }
  static async remove(tenant: TenantContext, id: string) {
    authorize(tenant, Role.ADMIN);
    await Repo.remove(tenant.workspaceId, id);
  }
  /** Returns true when a configured rule owns this event (including a paused rule). */
  static async handleLeadEvent(trigger: Exclude<AutomationTrigger, 'lead.follow_up_due'>, lead: AutomationLead): Promise<boolean> {
    try {
      const rule = await Repo.byTrigger(lead.workspaceId, trigger);
      if (!rule || rule.status === 'draft' || rule.status === 'deleted') return false;
      if (rule.status === 'active' && matchesRule(rule, lead)) await Repo.enqueue(rule, lead, eventKey(trigger, lead));
      return true;
    } catch (error) {
      // Rollout must not break existing lead notifications before the migration.
      if (automationSchemaMissing(error)) return false;
      console.warn('[automation] event could not be queued; default alert suppressed to respect workspace rules');
      return true;
    }
  }
  static async execute(run: AutomationRun) {
    try {
      const rule = await Repo.get(run.workspaceId, run.ruleId);
      if (!rule || rule.status !== 'active' || rule.revision !== run.ruleRevision) {
        return await Repo.finish(run, 'skipped', 'Rule was paused, edited, or deleted.');
      }
      const lead = await Repo.currentLead(run.workspaceId, run.leadId);
      if (!lead || lead.ownerId !== run.lead.ownerId || !matchesRule(rule, lead) ||
        (rule.trigger === 'lead.follow_up_due' && lead.nextFollowUpAt !== run.lead.nextFollowUpAt)) {
        return await Repo.finish(run, 'skipped', 'Lead no longer matches this event.');
      }
      const recipient = await NotificationRepository.recipient(run.workspaceId, lead.ownerId!);
      const notification = previewNotification(rule, lead);
      if (!recipient || !recipient.preferences[NotificationRepository.preferenceFor(notification.type)]) {
        return await Repo.finish(run, 'skipped', 'Owner left the workspace or disabled this notification category.');
      }
      const delivery = await NotificationRepository.createAutomationNotification(run.workspaceId, {
        ...notification, recipientId: lead.ownerId!, eventKey: run.eventKey,
      });
      if (delivery.status === 'skipped') return await Repo.finish(run, 'skipped', 'Owner left the workspace or disabled this notification category.');
      if (delivery.status === 'created') void broadcastNotification(delivery.supabaseUserId, delivery.notification);
      await Repo.finish(run, 'succeeded', delivery.status === 'created' ? 'Notification saved' : 'Notification already saved; duplicate prevented');
    } catch {
      await Repo.finish(run, 'failed', 'Notification could not be saved. The worker retries up to three times.');
    }
  }
  static async dispatch() {
    const due = await Repo.dueCandidates();
    for (const { rule, lead } of due) await Repo.enqueue(rule, lead, eventKey(rule.trigger, lead));
    let processed = 0;
    for (; processed < 25; processed++) {
      const run = await Repo.claim();
      if (!run) break;
      await this.execute(run);
    }
    return { dueScanned: due.length, processed };
  }
}
