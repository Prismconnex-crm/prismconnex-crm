import type { TenantContext } from '@/lib/auth/tenant';
import { authorize, Role } from '@/lib/rbac/authorize';
import { BadRequestError, NotFoundError } from '@/lib/http/errors';
import {
  RuleInputSchema, RuleUpdateSchema, type AutomationEvent, type AutomationGraph, type AutomationOverviewDTO,
  type AutomationRuleDTO, type ExecutionStatus, type RuleInput, type TriggerType,
} from '@/models/automation';
import { AutomationRepository as Repo, type ClaimedExecution } from '@/repositories/automation.repository';
import { automationSchemaMissing, triggerOf, validateGraph } from '@/lib/automation/graph';
import { runGraph, type RunOutcome } from '@/lib/automation/interpreter';
import { eventKeyFor, loopBlocked, MAX_ATTEMPTS, nextOccurrence, retryDelayMs, triggerMatches } from '@/lib/automation/policy';
import { buildActionHandlers } from '@/services/automation-actions';
import { NotificationService } from '@/services/notification.service';

const SCHEDULE_KIND = 'automation.schedule';

function requireTrigger(graph: AutomationGraph): TriggerType {
  const trigger = triggerOf(graph);
  if (!trigger) throw new BadRequestError('Add exactly one trigger to the workflow before saving.');
  return trigger.type;
}

async function load(tenant: TenantContext, id: string) {
  const rule = await Repo.get(tenant.workspaceId, id);
  if (!rule || rule.status === 'deleted') throw new NotFoundError('Automation not found');
  return rule;
}

/** Logged without lead data: automation errors never fail the CRM write that emitted them. */
function warn(message: string, error: unknown) {
  console.warn(`[automation] ${message}`, error instanceof Error ? error.name : 'unknown');
}

export class AutomationService {
  // ─── Read ───────────────────────────────────────────────────────────────

  static async overview(tenant: TenantContext): Promise<AutomationOverviewDTO> {
    authorize(tenant, Role.VIEWER);
    const [rules, { stats, lastSuccess, nextRuns }] = await Promise.all([Repo.list(tenant.workspaceId), Repo.stats(tenant.workspaceId)]);
    return {
      rules: rules.map((r) => ({ ...r, lastSuccessAt: lastSuccess.get(r.id) ?? null, nextRunAt: r.status === 'active' ? nextRuns.get(r.id) ?? null : null })),
      stats, canManage: tenant.role === Role.ADMIN, activeRules: rules.filter((r) => r.status === 'active').length,
    };
  }

  static async get(tenant: TenantContext, id: string) {
    authorize(tenant, Role.VIEWER);
    return load(tenant, id);
  }

  static async versions(tenant: TenantContext, id: string) {
    authorize(tenant, Role.VIEWER);
    await load(tenant, id);
    return Repo.versions(tenant.workspaceId, id);
  }

  static async executions(tenant: TenantContext, filter: { ruleId?: string; status?: ExecutionStatus; before?: string; limit?: number }) {
    authorize(tenant, Role.VIEWER);
    return Repo.history(tenant.workspaceId, filter);
  }

  static async execution(tenant: TenantContext, id: string) {
    authorize(tenant, Role.VIEWER);
    const execution = await Repo.getExecution(tenant.workspaceId, id);
    if (!execution) throw new NotFoundError('Execution not found');
    return { execution, logs: await Repo.logs(tenant.workspaceId, id) };
  }

  // ─── Write (administrators) ─────────────────────────────────────────────

  static async create(tenant: TenantContext, raw: unknown) {
    authorize(tenant, Role.ADMIN);
    const input = RuleInputSchema.parse(raw);
    return Repo.create(tenant.workspaceId, tenant.userId, input, requireTrigger(input.graph));
  }

  /** Edits the working copy; executions keep running the published version until it is republished. */
  static async update(tenant: TenantContext, id: string, raw: unknown) {
    authorize(tenant, Role.ADMIN);
    const { expectedRevision, ...input } = RuleUpdateSchema.parse(raw);
    const current = await load(tenant, id);
    const trigger = requireTrigger(input.graph);
    if (current.publishedVersion && trigger !== current.trigger) {
      throw new BadRequestError('The trigger of a published automation cannot change. Duplicate it to use a different trigger.');
    }
    return Repo.update(tenant.workspaceId, id, input, trigger, expectedRevision);
  }

  /** Validates, snapshots a new version, activates and (for schedules) books the next run. */
  static async activate(tenant: TenantContext, id: string, expectedRevision: number) {
    authorize(tenant, Role.ADMIN);
    const rule = await load(tenant, id);
    const parsed = RuleInputSchema.safeParse({ name: rule.name, graph: rule.graph, reentry: rule.reentry });
    if (!parsed.success) throw new BadRequestError('Some steps are not fully configured. Open each highlighted step and complete it.');
    const { valid, errors } = validateGraph(rule.graph);
    if (!valid) throw new BadRequestError(`Fix the workflow before activating: ${Array.from(new Set(errors.map((e) => e.message))).join('; ')}`);
    const version = await Repo.publish(tenant.workspaceId, id, tenant.userId, expectedRevision);
    await this.scheduleNext(tenant.workspaceId, id, rule.graph, version);
    return load(tenant, id);
  }

  static async pause(tenant: TenantContext, id: string, expectedRevision?: number) {
    authorize(tenant, Role.ADMIN);
    const rule = await Repo.setStatus(tenant.workspaceId, id, 'paused', expectedRevision);
    await Repo.cancelJobsForRule(tenant.workspaceId, id);
    return rule;
  }

  static async resume(tenant: TenantContext, id: string, expectedRevision?: number) {
    authorize(tenant, Role.ADMIN);
    const current = await load(tenant, id);
    if (!current.publishedVersion) throw new BadRequestError('Activate this automation first.');
    const rule = await Repo.setStatus(tenant.workspaceId, id, 'active', expectedRevision);
    const published = await Repo.version(tenant.workspaceId, id, current.publishedVersion);
    if (published) await this.scheduleNext(tenant.workspaceId, id, published.graph, current.publishedVersion);
    return rule;
  }

  static async duplicate(tenant: TenantContext, id: string) {
    authorize(tenant, Role.ADMIN);
    const rule = await load(tenant, id);
    const input: RuleInput = { name: `Copy of ${rule.name}`.slice(0, 100), description: rule.description ?? undefined, graph: rule.graph, reentry: rule.reentry };
    return Repo.create(tenant.workspaceId, tenant.userId, input, rule.trigger);
  }

  static async restore(tenant: TenantContext, id: string, version: number, expectedRevision: number) {
    authorize(tenant, Role.ADMIN);
    const rule = await load(tenant, id);
    const snapshot = await Repo.version(tenant.workspaceId, id, version);
    if (!snapshot) throw new NotFoundError('Version not found');
    const input: RuleInput = { name: rule.name, description: rule.description ?? undefined, graph: snapshot.graph, reentry: rule.reentry };
    return Repo.update(tenant.workspaceId, id, input, requireTrigger(snapshot.graph), expectedRevision);
  }

  static async remove(tenant: TenantContext, id: string) {
    authorize(tenant, Role.ADMIN);
    await Repo.softDelete(tenant.workspaceId, id);
  }

  static async decide(tenant: TenantContext, executionId: string, nodeId: string, approve: boolean) {
    authorize(tenant, Role.ADMIN);
    await Repo.decideApproval(tenant.workspaceId, executionId, nodeId, approve, { id: tenant.userId, email: tenant.email });
  }

  static async retry(tenant: TenantContext, executionId: string) {
    authorize(tenant, Role.ADMIN);
    await Repo.retry(tenant.workspaceId, executionId);
  }

  /** Runs the working graph against a real lead with every action simulated: nothing is written or sent. */
  static async testRun(tenant: TenantContext, id: string, leadId: string): Promise<RunOutcome> {
    authorize(tenant, Role.ADMIN);
    const rule = await load(tenant, id);
    const lead = await Repo.currentLead(tenant.workspaceId, leadId);
    if (!lead) throw new NotFoundError('Lead not found');
    const trigger = triggerOf(rule.graph);
    if (!trigger) throw new BadRequestError('Add a trigger before testing.');
    const handlers = buildActionHandlers({ tenant, rule, causedBy: { executionId: 'test', ruleId: rule.id, chain: [rule.id], depth: 1 } });
    return runGraph({
      graph: rule.graph, startAt: trigger.id, lead, completed: new Set(), approved: new Set(),
      handlers, executionId: 'test', simulate: true, now: new Date(),
    });
  }

  // ─── Engine ─────────────────────────────────────────────────────────────

  /**
   * Called by CRM services after a write. Never throws. `owned` tells the
   * caller whether a configured rule replaces its legacy default alert.
   */
  static async emit(event: AutomationEvent): Promise<{ owned: boolean; enqueued: number }> {
    try {
      const rules = await Repo.activeRulesFor(event.workspaceId, event.trigger);
      let enqueued = 0;
      for (const rule of rules) {
        if (loopBlocked(event, rule.id)) continue;
        const trigger = triggerOf(rule.publishedGraph);
        if (!trigger || !triggerMatches(trigger, event)) continue;
        if (await this.enqueue(rule, event)) enqueued++;
      }
      const owned = rules.length > 0 || await Repo.hasOwningRule(event.workspaceId, event.trigger);
      return { owned, enqueued };
    } catch (error) {
      if (automationSchemaMissing(error)) return { owned: false, enqueued: 0 };
      warn('event could not be queued; default alert suppressed to respect workspace rules', error);
      return { owned: true, enqueued: 0 };
    }
  }

  private static enqueue(rule: Pick<AutomationRuleDTO, 'id' | 'workspaceId' | 'reentry' | 'publishedVersion'>, event: AutomationEvent) {
    return Repo.enqueue({
      workspaceId: event.workspaceId, ruleId: rule.id, version: rule.publishedVersion!, leadId: event.lead.id,
      eventKey: eventKeyFor(event, rule.reentry, new Date()),
      payload: { trigger: event.trigger, lead: event.lead, previous: event.previous, occurredAt: event.occurredAt },
      depth: event.causedBy?.depth ?? 0, causedBy: event.causedBy ?? null,
    });
  }

  private static async scheduleNext(workspaceId: string, ruleId: string, graph: AutomationGraph, version: number, after = new Date()) {
    const trigger = triggerOf(graph);
    if (trigger?.type !== 'schedule') return;
    const runAt = nextOccurrence(trigger.config.schedule, after);
    await Repo.upsertJob(workspaceId, SCHEDULE_KIND, `schedule:${ruleId}:${runAt.toISOString()}`, runAt, { ruleId, version });
  }

  /**
   * One scheduler tick (the protected dispatch route, every minute): due
   * schedule occurrences, due follow-ups, then ready executions until the
   * budget is spent. Safe to run on overlapping workers.
   */
  static async dispatch({ budgetMs = 50_000, maxClaims = 200 } = {}) {
    const started = Date.now();
    const timeLeft = () => Date.now() - started < budgetMs;
    let jobs = 0, followUps = 0, processed = 0;

    for (let job = await Repo.claimJob(); job; job = timeLeft() ? await Repo.claimJob() : null) {
      jobs++;
      await this.runScheduleJob(job).catch(async (error) => {
        warn('schedule job failed', error);
        await Repo.finishJob(job!.id, job!.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', 'Schedule run failed; it will be retried.');
      });
    }

    for (const due of await Repo.dueFollowUps()) {
      const lead = await Repo.currentLead(due.workspaceId, due.leadId);
      if (!lead) continue;
      await this.emit({ workspaceId: due.workspaceId, trigger: 'lead.follow_up_due', lead, occurredAt: due.dueAt });
      followUps++;
    }

    while (processed < maxClaims && timeLeft()) {
      const execution = await Repo.claim();
      if (!execution) break;
      await this.execute(execution);
      processed++;
    }
    return { jobs, followUps, processed };
  }

  private static async runScheduleJob(job: { id: string; workspaceId: string; runAt: string; payload: Record<string, unknown> }) {
    const ruleId = String(job.payload.ruleId ?? '');
    const rule = await Repo.get(job.workspaceId, ruleId);
    if (!rule || rule.status !== 'active' || !rule.publishedVersion) return Repo.finishJob(job.id, 'cancelled', 'Automation is no longer active');
    const published = await Repo.version(job.workspaceId, ruleId, rule.publishedVersion);
    const trigger = published && triggerOf(published.graph);
    if (!published || trigger?.type !== 'schedule') return Repo.finishJob(job.id, 'cancelled', 'Automation no longer runs on a schedule');
    for (const leadId of await Repo.leadsForSchedule(job.workspaceId)) {
      const lead = await Repo.currentLead(job.workspaceId, leadId);
      if (!lead) continue;
      const event: AutomationEvent = { workspaceId: job.workspaceId, trigger: 'schedule', lead, occurredAt: job.runAt, occurrenceKey: job.runAt };
      if (triggerMatches(trigger, event)) await this.enqueue(rule, event);
    }
    await this.scheduleNext(job.workspaceId, ruleId, published.graph, rule.publishedVersion, new Date(job.runAt));
    await Repo.finishJob(job.id, 'succeeded');
  }

  private static async execute(execution: ClaimedExecution) {
    const finish = (patch: Parameters<typeof Repo.finish>[1]) => Repo.finish(execution, patch);
    try {
      const rule = await Repo.get(execution.workspaceId, execution.ruleId);
      if (!rule || rule.status === 'deleted') return await finish({ status: 'cancelled', cursor: execution.cursor, error: 'Automation was deleted' });
      const published = await Repo.version(execution.workspaceId, execution.ruleId, execution.version);
      const trigger = published && triggerOf(published.graph);
      if (!published || !trigger) return await finish({ status: 'failed', cursor: execution.cursor, error: 'The workflow version for this run is missing' });
      const tenant = await Repo.publisherTenant(execution.workspaceId, rule.publishedById ?? rule.createdById);
      if (!tenant) return await finish({ status: 'skipped', cursor: execution.cursor, error: 'The rule publisher is no longer a workspace member. Republish the automation.' });
      // Actions run with the publisher's identity and mailbox; a demoted publisher must not keep that power.
      if (tenant.role !== Role.ADMIN) return await finish({ status: 'skipped', cursor: execution.cursor, error: 'The rule publisher is no longer an administrator. An administrator must republish the automation.' });
      const lead = await Repo.currentLead(execution.workspaceId, execution.leadId);
      if (!lead) return await finish({ status: 'skipped', cursor: execution.cursor, error: 'Lead no longer exists' });

      const causedBy = {
        executionId: execution.id, ruleId: rule.id,
        chain: [...(execution.causedBy?.chain ?? []), rule.id], depth: execution.depth + 1,
      };
      const outcome = await runGraph({
        graph: published.graph, startAt: execution.cursor ?? trigger.id, lead,
        completed: await Repo.completedNodes(execution.id), approved: Repo.approvedNodes(execution),
        handlers: buildActionHandlers({ tenant, rule, causedBy }), executionId: execution.id, simulate: false, now: new Date(),
        beforeAction: (node) => Repo.claimStep(execution.id, node.id, node.type),
      });
      for (const step of outcome.steps) await Repo.logStep(execution.id, step);

      switch (outcome.status) {
        case 'succeeded': case 'stopped':
          return await finish({ status: 'succeeded', cursor: null, error: outcome.status === 'stopped' ? 'Stopped by workflow' : null });
        case 'waiting':
          return await finish({ status: 'waiting', cursor: outcome.cursor, resumeAt: outcome.resumeAt });
        case 'awaiting_approval':
          await finish({ status: 'awaiting_approval', cursor: outcome.cursor });
          await NotificationService.createSystem(execution.workspaceId, tenant.userId, {
            type: 'task.reminder', eventKey: `automation-approval:${execution.id}:${outcome.cursor}`,
            title: 'Automation step needs approval', description: `${rule.name}: review the waiting step for ${lead.fullName || 'a lead'}.`,
            href: '/app/automation?tab=executions&status=awaiting_approval',
          }).catch(() => undefined);
          return;
        case 'failed': {
          const attempt = execution.attempts + 1;
          const retry = Boolean(outcome.retryable) && attempt < MAX_ATTEMPTS;
          return await finish({
            status: 'failed', cursor: outcome.cursor, retryable: retry, error: outcome.error ?? 'Step failed',
            resumeAt: retry ? new Date(Date.now() + retryDelayMs(attempt)) : null,
          });
        }
      }
    } catch (error) {
      warn('execution failed unexpectedly', error);
      const attempt = execution.attempts + 1;
      await finish({
        status: 'failed', cursor: execution.cursor, retryable: attempt < MAX_ATTEMPTS,
        error: 'Automation could not run this step. It will be retried.', resumeAt: new Date(Date.now() + retryDelayMs(attempt)),
      }).catch(() => undefined);
    }
  }
}
