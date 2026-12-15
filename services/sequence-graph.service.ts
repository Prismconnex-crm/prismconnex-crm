import type { TenantContext } from '@/lib/auth/tenant';
import { authorize, Role } from '@/lib/rbac/authorize';
import { ApiError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/lib/http/errors';
import { startNodeOf, validateSequenceGraph } from '@/lib/sequences/graph';
import type { EngineLead } from '@/models/automation';
import {
  BulkRecipientActionSchema, EnrollSchema, GraphSequenceDraftSchema, PreviewSchema, ProspectImportSchema, RecipientActionSchema, RecipientQuerySchema,
  SequenceGraphSettingsSchema, SequenceVersionActionSchema, TestSendSchema, isSequenceStart,
  type GraphSequenceConfig, type SequenceGraph, type SequenceNodeConfig,
} from '@/models/sequence-graph';
import type { RecipientSnapshot } from '@/models/sequence';
import { SequenceGraphRepository as Repo, type GraphSequence } from '@/repositories/sequence-graph.repository';
import { SequenceOnboardingRepository } from '@/repositories/sequence-onboarding.repository';
import { settingsFingerprint, settingsProblems } from '@/lib/sequences/onboarding';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';
import { SequenceGraphRunner, sequenceFacts } from '@/services/sequence-graph-runner';
import { GmailIntegrationService } from '@/services/gmail-integration.service';
import { OutlookIntegrationService } from '@/services/outlook-integration.service';
import { AuditService } from '@/lib/audit/audit.service';
import { prisma } from '@/lib/db/prisma';
import { runGraph } from '@/lib/automation/interpreter';
import { renderTemplate } from '@/lib/automation/personalize';
import { composeEmail } from '@/lib/sequences/email-format';
import { unsubscribeConfigured } from '@/lib/sequences/unsubscribe';
import { AutomationRepository } from '@/repositories/automation.repository';
import { SequenceInsightsRepository } from '@/repositories/sequence-insights.repository';
import { SequenceProspectsRepository, type Prospect } from '@/repositories/sequence-prospects.repository';
import { z } from 'zod';

const validEmail = (email: string) => z.string().email().max(254).regex(/^[^\s"\\]+$/).safeParse(email).success;

/** Audit failures never undo the action they describe. */
async function audit(tenant: TenantContext, id: string, action: string) {
  await AuditService.log(tenant.workspaceId, tenant.userId, 'Sequence', id, action).catch(() => undefined);
}

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestError(result.error.issues.map((i) => i.message).join('; '));
  return result.data;
}

function assertValid(graph: SequenceGraph, config?: Pick<GraphSequenceConfig, 'event'>) {
  const { valid, errors } = validateSequenceGraph(graph, { hasEvent: Boolean(config?.event?.date) });
  if (!valid) throw new ApiError('Fix the highlighted steps before activating.', 422, { errors });
}

function requireRevision(value: number | undefined): number {
  if (value === undefined) throw new BadRequestError('Reload the sequence and try again (missing revision).');
  return value;
}

/** Lifecycle of graph (conditional) sequences; ownership rules match linear sequences. */
export class SequenceGraphService {
  static async owned(tenant: TenantContext, id: string): Promise<GraphSequence> {
    authorize(tenant, Role.SALES_REP);
    const sequence = await Repo.get(tenant.workspaceId, id);
    if (!sequence) throw new NotFoundError('Sequence not found');
    if (sequence.config.ownerId !== tenant.userId) throw new ForbiddenError('Only the sequence owner can send or change this sequence.');
    return sequence;
  }

  static async detail(tenant: TenantContext, id: string) {
    const sequence = await Repo.get(tenant.workspaceId, id);
    if (!sequence) throw new NotFoundError('Sequence not found');
    const [recipients, activity, versions] = await Promise.all([
      Repo.recipients(tenant.workspaceId, id), Repo.activity(tenant.workspaceId, id), Repo.versions(tenant.workspaceId, id),
    ]);
    return { sequence, recipients, activity, versions, canManage: sequence.config.ownerId === tenant.userId };
  }

  static async create(tenant: TenantContext, input: unknown) {
    authorize(tenant, Role.SALES_REP);
    const data = parse(GraphSequenceDraftSchema, input);
    if (data.recipients.length) await SequenceRepository.resolveRecipients(tenant.workspaceId, data.recipients);
    const { expectedRevision: _ignored, ...rest } = data;
    void _ignored;
    const id = await Repo.create(tenant, { ...rest, ownerId: tenant.userId, revision: 1 });
    await audit(tenant, id, 'sequence.created');
    return Repo.get(tenant.workspaceId, id);
  }

  static async save(tenant: TenantContext, id: string, input: unknown) {
    const current = await this.owned(tenant, id);
    const data = parse(GraphSequenceDraftSchema, input);
    const expected = requireRevision(data.expectedRevision);
    if (current.status === 'archived') throw new BadRequestError('Unarchive this sequence before editing it.');
    if (data.recipients.length && current.status === 'draft') await SequenceRepository.resolveRecipients(tenant.workspaceId, data.recipients);
    if (current.status !== 'draft' && current.config.event && !data.event)
      throw new BadRequestError('A live event sequence keeps its event. Change the date instead, or duplicate the sequence.');
    const { expectedRevision: _ignored, confirmSettings, ...rest } = data;
    void _ignored;
    // The live version, sender pins and launch time are not editable here.
    const config: GraphSequenceConfig = {
      ...rest,
      onboarding: current.config.onboarding,
      // A live sequence keeps its provider: the pinned mailbox belongs to it.
      provider: current.status === 'draft' ? rest.provider : current.config.provider,
      ownerId: current.config.ownerId,
      revision: expected + 1,
      publishedVersion: current.config.publishedVersion,
      senderEmail: current.config.senderEmail,
      connectionId: current.config.connectionId,
      launchedAt: current.config.launchedAt,
      pauseReason: current.config.pauseReason,
    };
    if (confirmSettings) {
      // Getting started, step 5: only settings that would really work can be confirmed.
      const problems = settingsProblems(config, await SequenceService.senders(tenant));
      if (problems.length) throw new BadRequestError(`Fix these settings first: ${problems.join(' ')}`);
      config.onboarding = { ...config.onboarding, settingsReviewed: { at: new Date().toISOString(), fingerprint: settingsFingerprint(config) } };
    }
    await Repo.saveConfig(tenant.workspaceId, id, config, expected);
    // A moved event re-times everyone waiting on an event-relative step: wake them so the
    // runner re-reads the date (it only waits again, it never repeats a finished step).
    // Also when a date is set for the first time: those people were re-checking once a day.
    if (current.status !== 'draft' && config.event?.date && current.config.event?.date !== config.event.date)
      await Repo.wakeEventWaiters(tenant.workspaceId, id);
    return Repo.get(tenant.workspaceId, id);
  }

  static async action(tenant: TenantContext, id: string, input: unknown) {
    const { action, expectedRevision, version } = parse(SequenceVersionActionSchema, input);
    const sequence = await this.owned(tenant, id);
    const ws = tenant.workspaceId;

    if (action === 'activate') {
      if (sequence.status !== 'draft') throw new BadRequestError('Only drafts can be activated. Use Publish changes on a live sequence.');
      assertValid(sequence.config.graph, sequence.config);
      if (!sequenceDispatcherEnabled()) throw new BadRequestError("Configure the server's sequence dispatcher before activating. Drafts are available now.");
      const sender = await SequenceService.sender(tenant, sequence.config.provider);
      const published = await Repo.publish(ws, id, requireRevision(expectedRevision), tenant.userId,
        { senderEmail: sender.accountEmail ?? undefined, connectionId: sender.id, launchedAt: new Date().toISOString() }, 'active');
      const refs = sequence.config.recipients ?? [];
      const snapshots = refs.length ? await SequenceRepository.resolveRecipients(ws, refs, { dropUnavailable: true }) : [];
      const start = startNodeOf(sequence.config.graph)!.id;
      const enrolled = snapshots.length ? await Repo.enroll(ws, id, snapshots, start) : { added: 0, skipped: [] };
      await audit(tenant, id, 'sequence.activated');
      return { version: published.version, ...enrolled };
    }
    if (action === 'publish') {
      if (!['active', 'paused'].includes(sequence.status)) throw new BadRequestError('Activate the sequence first.');
      assertValid(sequence.config.graph, sequence.config);
      const published = await Repo.publish(ws, id, requireRevision(expectedRevision), tenant.userId);
      await audit(tenant, id, 'sequence.published');
      return { version: published.version };
    }
    if (action === 'pause') {
      await Repo.setStatus(ws, id, ['active'], 'paused');
      await audit(tenant, id, 'sequence.paused');
      return null;
    }
    if (action === 'resume') {
      if (!sequenceDispatcherEnabled()) throw new BadRequestError('The sequence dispatcher is not enabled yet.');
      const issue = await SequenceGraphRunner.mailboxIssue(tenant, sequence.config);
      if (issue) throw new BadRequestError(issue);
      await Repo.resume(ws, id);
      await audit(tenant, id, 'sequence.resumed');
      return null;
    }
    if (action === 'archive') {
      await Repo.archive(ws, id);
      await audit(tenant, id, 'sequence.archived');
      return null;
    }
    if (action === 'unarchive') {
      await Repo.unarchive(ws, id);
      await audit(tenant, id, 'sequence.unarchived');
      return null;
    }
    if (action === 'duplicate') {
      const copy: GraphSequenceConfig = {
        ...sequence.config,
        name: `${sequence.name.slice(0, 110)} (copy)`,
        ownerId: tenant.userId, revision: 1,
        publishedVersion: undefined, senderEmail: undefined, connectionId: undefined, launchedAt: undefined,
        pauseReason: undefined, archivedFrom: undefined, onboarding: undefined,
      };
      const newId = await Repo.create(tenant, copy);
      await audit(tenant, newId, 'sequence.duplicated');
      return Repo.get(ws, newId);
    }
    // restore
    if (!version) throw new BadRequestError('Choose a version to restore');
    const snapshot = await Repo.version(ws, id, version);
    if (!snapshot) throw new NotFoundError('Version not found');
    const expected = requireRevision(expectedRevision);
    await Repo.saveConfig(ws, id, { ...sequence.config, graph: snapshot.graph, revision: expected + 1 }, expected);
    return Repo.get(ws, id);
  }

  static async enroll(tenant: TenantContext, id: string, input: unknown) {
    const { recipients } = parse(EnrollSchema, input);
    const sequence = await this.owned(tenant, id);
    const snapshots = await SequenceRepository.resolveRecipients(tenant.workspaceId, recipients);
    const result = await this.enrollSnapshots(sequence, snapshots);
    await audit(tenant, id, 'sequence.recipients_enrolled');
    return result;
  }

  /** Automation "Enroll in sequence": a lead with an email joins an active sequence. */
  static async enrollLead(workspaceId: string, sequenceId: string, lead: EngineLead) {
    const sequence = await Repo.get(workspaceId, sequenceId);
    if (!sequence) throw new NotFoundError('Sequence not found');
    if (!lead.email?.trim()) return { added: 0, skipped: [{ email: '', reason: 'no email' }] };
    const full = (lead.fullName ?? '').trim();
    const snapshot: RecipientSnapshot = {
      kind: 'lead', sourceId: lead.id, email: lead.email.trim().toLowerCase(),
      firstName: full.split(' ')[0] ?? '', companyName: lead.companyName ?? '',
    };
    return this.enrollSnapshots(sequence, [snapshot]);
  }

  private static async enrollSnapshots(sequence: GraphSequence, snapshots: RecipientSnapshot[]) {
    if (sequence.status !== 'active' || !sequence.config.publishedVersion) throw new ConflictError('Recipients can only be added to an active sequence');
    const live = await Repo.version(sequence.workspaceId, sequence.id, sequence.config.publishedVersion);
    const start = live ? startNodeOf(live.graph) : null;
    if (!start) throw new ConflictError('The live version of this sequence is missing. Publish it again.');
    return Repo.enroll(sequence.workspaceId, sequence.id, snapshots, start.id);
  }

  static async recipientAction(tenant: TenantContext, id: string, input: unknown) {
    const { action, recipientId } = parse(RecipientActionSchema, input);
    await this.owned(tenant, id);
    const ws = tenant.workspaceId;
    const recipient = await Repo.recipient(ws, id, recipientId);
    if (!recipient) throw new NotFoundError('Recipient not found');

    if (action === 'stop') {
      await Repo.updateRecipient(ws, recipientId, ['active', 'processing', 'review', 'paused'], { status: 'stopped', cursor: null, note: 'Stopped by sequence owner' });
      return null;
    }
    if (recipient.status !== 'review' || !recipient.cursor) throw new BadRequestError('Only recipients that need review can be retried or skipped.');
    const key = { id: recipient.id, workspaceId: ws, enrollment: recipient.enrollment };
    const live = recipient.version ? await Repo.version(ws, id, recipient.version) : null;
    const node = live?.graph.nodes.find((n) => n.id === recipient.cursor);
    if (!node) throw new BadRequestError('This step no longer exists in the version this recipient runs. Stop the recipient instead.');

    if (action === 'retry') {
      if ((await Repo.stepStatus(key, node.id)) === 'uncertain')
        throw new BadRequestError('This email may already have been sent. Check the Sent folder, then skip the step instead of retrying.');
      await Repo.updateRecipient(ws, recipientId, ['review'], { status: 'active', cursor: node.id, note: 'Retry requested by sequence owner' });
      return null;
    }
    await Repo.markSkipped(key, { id: node.id, type: node.type }, 'Skipped by sequence owner');
    await Repo.updateRecipient(ws, recipientId, ['review'], { status: 'active', cursor: node.id, note: 'Step skipped by sequence owner' });
    return null;
  }

  static async remove(tenant: TenantContext, id: string) {
    await this.owned(tenant, id);
    await Repo.softDelete(tenant.workspaceId, id, tenant.userId);
    await audit(tenant, id, 'sequence.deleted');
  }

  // ─── Recipients ────────────────────────────────────────────────────────────

  static async recipientPage(tenant: TenantContext, id: string, input: unknown) {
    const query = parse(RecipientQuerySchema, input);
    const sequence = await Repo.get(tenant.workspaceId, id);
    if (!sequence) throw new NotFoundError('Sequence not found');
    return { ...(await Repo.recipientPage(tenant.workspaceId, id, query)), page: query.page, pageSize: query.pageSize };
  }

  static async bulkRecipients(tenant: TenantContext, id: string, input: unknown) {
    const { action, recipientIds } = parse(BulkRecipientActionSchema, input);
    await this.owned(tenant, id);
    const changed = await Repo.bulkRecipients(tenant.workspaceId, id, recipientIds, action);
    await audit(tenant, id, `sequence.recipients_${action}`);
    return { changed, unchanged: recipientIds.length - changed };
  }

  /**
   * Enrolls people from CSV rows, Find Shows exhibitor contacts or saved
   * companies' contacts. Each becomes (or reuses) a workspace lead first. On a
   * draft the leads join the activation list instead.
   */
  static async importProspects(tenant: TenantContext, id: string, input: unknown) {
    const data = parse(ProspectImportSchema, input);
    const sequence = await this.owned(tenant, id);
    if (!['draft', 'active'].includes(sequence.status)) throw new BadRequestError('Resume the sequence before adding people.');
    const ws = tenant.workspaceId;
    let prospects: Prospect[] = [];
    const invalid: string[] = [];
    if (data.source === 'csv') {
      for (const row of data.rows) {
        const email = row.email.trim().toLowerCase();
        if (!validEmail(email)) { invalid.push(row.email.slice(0, 254)); continue; }
        const fullName = (row.fullName || [row.firstName, row.lastName].filter(Boolean).join(' ')).trim();
        prospects.push({ email, fullName, companyName: row.companyName ?? '', jobTitle: row.jobTitle ?? '', country: row.country ?? '' });
      }
    } else if (data.source === 'event') {
      const rows = await SequenceProspectsRepository.eventContacts(data.eventSlug, { ids: data.contactIds });
      prospects = rows.filter((r) => validEmail(r.email.trim().toLowerCase()))
        .map((r) => ({ email: r.email.trim().toLowerCase(), fullName: r.fullName, companyName: r.companyName ?? '', jobTitle: r.jobTitle ?? '', country: r.country ?? '' }));
    } else {
      const rows = await SequenceProspectsRepository.companyContacts(ws, { ids: data.contactIds });
      prospects = rows.filter((r) => validEmail(r.email.trim().toLowerCase()))
        .map((r) => ({ email: r.email.trim().toLowerCase(), fullName: r.fullName, companyName: r.companyName, jobTitle: r.jobTitle ?? '', country: r.location ?? '' }));
    }
    const sender = sequence.config.senderEmail?.toLowerCase();
    if (sender) prospects = prospects.filter((p) => p.email !== sender);
    if (!prospects.length) return { added: 0, leadsCreated: 0, skipped: [], invalid, queued: 0 };

    const source = data.source === 'csv' ? 'IMPORT' : data.source === 'event' ? 'EVENT' : 'DISCOVERY';
    const { leadIds, created } = await SequenceProspectsRepository.ensureLeads(ws, tenant.userId, source, prospects);
    const refs = leadIds.map((leadId) => ({ kind: 'lead' as const, id: leadId }));
    await audit(tenant, id, `sequence.import_${data.source}`);

    if (sequence.status === 'draft') {
      const existing = sequence.config.recipients ?? [];
      const known = new Set(existing.map((r) => `${r.kind}:${r.id}`));
      const merged = [...existing, ...refs.filter((r) => !known.has(`${r.kind}:${r.id}`))].slice(0, 500);
      const revision = requireRevision(data.expectedRevision);
      await Repo.saveConfig(ws, id, { ...sequence.config, recipients: merged, revision: revision + 1 }, revision);
      return { added: 0, leadsCreated: created, skipped: [], invalid, queued: merged.length - existing.length };
    }
    const snapshots = await SequenceRepository.resolveRecipients(ws, refs, { dropUnavailable: true });
    const enrolled = await this.enrollSnapshots(sequence, snapshots);
    return { ...enrolled, leadsCreated: created, invalid, queued: 0 };
  }

  // ─── Preview and test ──────────────────────────────────────────────────────

  /** The engine lead a preview or test renders for: a real lead or contact, or a labelled sample. */
  private static async previewLead(tenant: TenantContext, sequence: GraphSequence, ref?: { kind: 'lead' | 'contact'; id: string }): Promise<{ lead: EngineLead; label: string }> {
    const owner = await prisma.user.findUnique({ where: { id: sequence.config.ownerId }, select: { name: true, email: true } });
    const ownerName = owner?.name ?? owner?.email ?? null;
    const facts = sequenceFacts(sequence.config, ownerName);
    if (ref?.kind === 'lead') {
      const lead = await AutomationRepository.currentLead(tenant.workspaceId, ref.id);
      if (!lead) throw new NotFoundError('Lead not found');
      return { lead: { ...lead, extra: { ...facts, ...lead.extra } }, label: lead.fullName || lead.email || 'Lead' };
    }
    if (ref?.kind === 'contact') {
      const [snapshot] = await SequenceRepository.resolveRecipients(tenant.workspaceId, [ref], { dropUnavailable: true });
      if (!snapshot) throw new NotFoundError('Contact not found or has no valid email');
      return {
        lead: { id: snapshot.sourceId, workspaceId: tenant.workspaceId, fullName: snapshot.firstName || null, email: snapshot.email, phone: null, jobTitle: null, companyName: snapshot.companyName || null, country: null, ownerId: sequence.config.ownerId, ownerName, status: '', source: '', score: 0, nextFollowUpAt: null, updatedAt: new Date().toISOString(), extra: facts },
        label: snapshot.firstName || snapshot.email,
      };
    }
    return {
      lead: { id: 'sample', workspaceId: tenant.workspaceId, fullName: 'Alex Morgan', email: 'alex@example.com', phone: null, jobTitle: 'Head of Operations', companyName: 'Example Industries', country: 'United Kingdom', ownerId: sequence.config.ownerId, ownerName, status: 'NEW', source: 'MANUAL', score: 40, nextFollowUpAt: null, updatedAt: new Date().toISOString(), extra: { Industry: 'Manufacturing', ...facts } },
      label: 'Sample person (not a real recipient)',
    };
  }

  static async preview(tenant: TenantContext, id: string, input: unknown) {
    const data = parse(PreviewSchema, input);
    const sequence = await Repo.get(tenant.workspaceId, id);
    if (!sequence) throw new NotFoundError('Sequence not found');
    const { lead, label } = await this.previewLead(tenant, sequence, data.recipient);
    // The builder's unsaved graph when sent, so the preview matches what is on screen.
    const graph = data.graph ?? sequence.config.graph;
    const settings = SequenceGraphSettingsSchema.parse(sequence.config.settings ?? {});
    const link = settings.unsubscribeLink && unsubscribeConfigured() ? '(unsubscribe link)' : null;

    if (data.mode === 'email') {
      const node = graph.nodes.find((n) => n.id === data.nodeId && n.type === 'send_email');
      if (!node) throw new NotFoundError('This email step is no longer in the sequence.');
      const c = node.config as SequenceNodeConfig<'send_email'>;
      const render = (source: { subject: string; body: string }) => {
        const subject = renderTemplate(source.subject, lead, c.fallbacks);
        const body = renderTemplate(source.body, lead, c.fallbacks);
        const composed = composeEmail(body.text, link);
        return { subject: subject.text, html: composed.html, text: composed.text, missing: Array.from(new Set([...subject.missing, ...body.missing])) };
      };
      return { label, variants: { A: render(c), ...(c.variantB ? { B: render(c.variantB) } : {}) } };
    }

    // Path preview: walk the draft without side effects, with the outcomes the user assumes.
    const assume = data.assume ?? {};
    const simulated = await runGraph({
      graph, startAt: startNodeOf(graph)?.id ?? '', completed: new Set(), approved: new Set(), executionId: 'preview', simulate: true, now: new Date(),
      isStart: isSequenceStart,
      lead: { ...lead, extra: { ...lead.extra, replied: String(Boolean(assume.replied)), bounced: String(Boolean(assume.bounced)), meetingBooked: String(Boolean(assume.meetingBooked)), autoReplied: String(Boolean(assume.autoReplied)), lastTask: assume.lastTask ?? 'completed' } },
      handlers: Object.fromEntries(['send_email', 'manual_email_task', 'call_task', 'linkedin_task', 'meeting_task', 'internal_task', 'notify'].map((type) => [type, async () => ({ status: 'succeeded' as const, message: type === 'send_email' ? 'Would send this email' : type === 'notify' ? 'Would notify' : 'Would create this task' })])),
    });
    return { label, status: simulated.status, steps: simulated.steps.map((s) => ({ nodeId: s.nodeId, nodeType: s.nodeType, status: s.status, message: s.message })) };
  }

  /** Sends one step's email to the owner's own sign-in address, never to a prospect. */
  static async test(tenant: TenantContext, id: string, input: unknown) {
    const data = parse(TestSendSchema, input);
    const sequence = await this.owned(tenant, id);
    const preview = await this.preview(tenant, id, { mode: 'email', nodeId: data.nodeId, recipient: data.recipient, graph: data.graph }) as { variants: Record<string, { subject: string; html: string; text: string; missing: string[] }> };
    const rendered = preview.variants[data.variant] ?? preview.variants.A;
    if (rendered.missing.length) throw new BadRequestError(`Missing personalization: ${rendered.missing.join(', ')}. Add a fallback first.`);
    await SequenceService.sender(tenant, sequence.config.provider);
    const subject = `[Test] ${rendered.subject}`.slice(0, 998);
    if (sequence.config.provider === 'gmail') {
      await GmailIntegrationService.sendRichMessage(tenant, { to: tenant.email, subject, text: rendered.text, html: rendered.html, fromName: sequence.config.senderName || undefined, replyTo: sequence.config.replyTo || undefined });
    } else {
      await OutlookIntegrationService.sendRichMessage(tenant, sequence.config.provider, { to: tenant.email, subject, html: rendered.html, replyTo: sequence.config.replyTo || undefined });
    }
    // The provider accepted it (that is not proof of delivery). Getting started, step 6.
    const acceptedAt = new Date().toISOString();
    await SequenceOnboardingRepository.mark(tenant.workspaceId, id, { testAccepted: { at: acceptedAt, to: tenant.email } })
      .catch((e) => console.error('[sequences] could not record the accepted test email', e instanceof Error ? e.message : e));
    return { sentTo: tenant.email, acceptedAt };
  }

  // ─── Analytics ─────────────────────────────────────────────────────────────

  static async analytics(tenant: TenantContext, id: string, input: { from?: string | null; to?: string | null }) {
    const sequence = await Repo.get(tenant.workspaceId, id);
    if (!sequence) throw new NotFoundError('Sequence not found');
    const to = input.to ? new Date(`${input.to}T00:00:00Z`) : new Date();
    const end = input.to ? new Date(to.getTime() + 86_400_000) : new Date(Date.now() + 60_000);
    const from = input.from ? new Date(`${input.from}T00:00:00Z`) : new Date(end.getTime() - 30 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(end.getTime()) || from >= end) throw new BadRequestError('Choose a valid date range');
    if (end.getTime() - from.getTime() > 366 * 86_400_000) throw new BadRequestError('Choose a range of at most one year');
    const data = await SequenceInsightsRepository.analytics(tenant.workspaceId, id, from, end);
    return { from: from.toISOString(), to: end.toISOString(), ...data };
  }

  static async history(tenant: TenantContext, id: string, recipientId: string) {
    const recipient = await Repo.recipient(tenant.workspaceId, id, recipientId);
    if (!recipient) throw new NotFoundError('Recipient not found');
    return Repo.history(tenant.workspaceId, recipientId);
  }
}
