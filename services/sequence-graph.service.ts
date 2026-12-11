import type { TenantContext } from '@/lib/auth/tenant';
import { authorize, Role } from '@/lib/rbac/authorize';
import { ApiError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/lib/http/errors';
import { startNodeOf, validateSequenceGraph } from '@/lib/sequences/graph';
import type { EngineLead } from '@/models/automation';
import {
  EnrollSchema, GraphSequenceDraftSchema, RecipientActionSchema, SequenceVersionActionSchema,
  type GraphSequenceConfig, type SequenceGraph,
} from '@/models/sequence-graph';
import type { RecipientSnapshot } from '@/models/sequence';
import { SequenceGraphRepository as Repo, type GraphSequence } from '@/repositories/sequence-graph.repository';
import { SequenceRepository } from '@/repositories/sequence.repository';
import { SequenceService, sequenceDispatcherEnabled } from '@/services/sequence.service';

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestError(result.error.issues.map((i) => i.message).join('; '));
  return result.data;
}

function assertValid(graph: SequenceGraph) {
  const { valid, errors } = validateSequenceGraph(graph);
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
    return Repo.get(tenant.workspaceId, id);
  }

  static async save(tenant: TenantContext, id: string, input: unknown) {
    const current = await this.owned(tenant, id);
    const data = parse(GraphSequenceDraftSchema, input);
    const expected = requireRevision(data.expectedRevision);
    if (data.recipients.length && current.status === 'draft') await SequenceRepository.resolveRecipients(tenant.workspaceId, data.recipients);
    const { expectedRevision: _ignored, ...rest } = data;
    void _ignored;
    // The live version, sender pins and launch time are not editable here.
    const config: GraphSequenceConfig = {
      ...rest,
      // A live sequence keeps its provider: the pinned mailbox belongs to it.
      provider: current.status === 'draft' ? rest.provider : current.config.provider,
      ownerId: current.config.ownerId,
      revision: expected + 1,
      publishedVersion: current.config.publishedVersion,
      senderEmail: current.config.senderEmail,
      connectionId: current.config.connectionId,
      launchedAt: current.config.launchedAt,
    };
    await Repo.saveConfig(tenant.workspaceId, id, config, expected);
    return Repo.get(tenant.workspaceId, id);
  }

  static async action(tenant: TenantContext, id: string, input: unknown) {
    const { action, expectedRevision, version } = parse(SequenceVersionActionSchema, input);
    const sequence = await this.owned(tenant, id);
    const ws = tenant.workspaceId;

    if (action === 'activate') {
      if (sequence.status !== 'draft') throw new BadRequestError('Only drafts can be activated. Use Publish changes on a live sequence.');
      assertValid(sequence.config.graph);
      if (!sequenceDispatcherEnabled()) throw new BadRequestError("Configure the server's sequence dispatcher before activating. Drafts are available now.");
      const sender = await SequenceService.sender(tenant, sequence.config.provider);
      const published = await Repo.publish(ws, id, requireRevision(expectedRevision), tenant.userId,
        { senderEmail: sender.accountEmail ?? undefined, connectionId: sender.id, launchedAt: new Date().toISOString() }, 'active');
      const refs = sequence.config.recipients ?? [];
      const snapshots = refs.length ? await SequenceRepository.resolveRecipients(ws, refs, { dropUnavailable: true }) : [];
      const start = startNodeOf(sequence.config.graph)!.id;
      const enrolled = snapshots.length ? await Repo.enroll(ws, id, snapshots, start) : { added: 0, skipped: [] };
      return { version: published.version, ...enrolled };
    }
    if (action === 'publish') {
      if (!['active', 'paused'].includes(sequence.status)) throw new BadRequestError('Activate the sequence first.');
      assertValid(sequence.config.graph);
      const published = await Repo.publish(ws, id, requireRevision(expectedRevision), tenant.userId);
      return { version: published.version };
    }
    if (action === 'pause') {
      await Repo.setStatus(ws, id, ['active'], 'paused');
      return null;
    }
    if (action === 'resume') {
      if (!sequenceDispatcherEnabled()) throw new BadRequestError('The sequence dispatcher is not enabled yet.');
      await SequenceService.sender(tenant, sequence.config.provider);
      await Repo.setStatus(ws, id, ['paused'], 'active');
      return null;
    }
    if (action === 'duplicate') {
      const copy: GraphSequenceConfig = {
        ...sequence.config,
        name: `${sequence.name.slice(0, 110)} (copy)`,
        ownerId: tenant.userId, revision: 1,
        publishedVersion: undefined, senderEmail: undefined, connectionId: undefined, launchedAt: undefined,
      };
      const newId = await Repo.create(tenant, copy);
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
    return this.enrollSnapshots(sequence, snapshots);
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
      await Repo.updateRecipient(ws, recipientId, ['active', 'review'], { status: 'stopped', cursor: null, note: 'Stopped by sequence owner' });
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
  }

  static async history(tenant: TenantContext, id: string, recipientId: string) {
    const recipient = await Repo.recipient(tenant.workspaceId, id, recipientId);
    if (!recipient) throw new NotFoundError('Recipient not found');
    return Repo.history(tenant.workspaceId, recipientId);
  }
}
