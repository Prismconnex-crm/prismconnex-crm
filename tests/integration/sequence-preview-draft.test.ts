import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Previews and test sends render the builder's unsaved graph when it is sent,
 * so what the user sees is what is on screen (not the last saved draft).
 */
const m = vi.hoisted(() => ({ get: vi.fn(), owner: vi.fn(), sender: vi.fn(), gmailSend: vi.fn() }));
vi.mock('@/repositories/sequence-graph.repository', () => ({ SequenceGraphRepository: { get: m.get } }));
vi.mock('@/repositories/sequence.repository', () => ({ SequenceRepository: { resolveRecipients: vi.fn() } }));
vi.mock('@/lib/audit/audit.service', () => ({ AuditService: { log: vi.fn() } }));
vi.mock('@/lib/db/prisma', () => ({ prisma: { user: { findUnique: m.owner } } }));
vi.mock('@/services/sequence.service', () => ({ SequenceService: { sender: m.sender }, sequenceDispatcherEnabled: () => true }));
vi.mock('@/services/gmail-integration.service', () => ({ GmailIntegrationService: { sendRichMessage: m.gmailSend } }));
vi.mock('@/services/outlook-integration.service', () => ({ OutlookIntegrationService: { sendRichMessage: vi.fn() } }));
import { SequenceGraphService as S } from '@/services/sequence-graph.service';
import { linearToGraph } from '@/lib/sequences/graph';

const owner = { workspaceId: 'w1', userId: 'u1', email: 'o@x.test', role: 'SALES_REP' } as const;
const saved = linearToGraph([{ waitDays: 0, subject: 'Saved subject', body: 'Saved body' }]);
const edited = { ...saved, nodes: saved.nodes.map((n) => (n.type === 'send_email' ? { ...n, config: { ...n.config, subject: 'Edited {{FirstName}}', body: 'Unsaved body' } } : n)) };
const emailId = saved.nodes.find((n) => n.type === 'send_email')!.id;
const sequence = {
  id: 's1', workspaceId: 'w1', name: 'Seq', status: 'draft', updatedAt: '',
  config: { mode: 'graph', name: 'Seq', provider: 'gmail', timezone: 'UTC', startHour: 9, endHour: 17, weekdays: [1, 2, 3, 4, 5], dailyLimit: 50, ownerId: 'u1', revision: 2, graph: saved, settings: {}, recipients: [] },
};

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue(sequence);
  m.owner.mockResolvedValue({ name: 'Owner', email: 'o@x.test' });
  m.sender.mockResolvedValue({ id: 'c1', accountEmail: 'o@x.test' });
  m.gmailSend.mockResolvedValue({ id: 'm1' });
});

describe('preview with unsaved changes', () => {
  it('renders the saved draft when no graph is sent', async () => {
    const out = await S.preview(owner as never, 's1', { mode: 'email', nodeId: emailId }) as { variants: { A: { subject: string; text: string } } };
    expect(out.variants.A.subject).toBe('Saved subject');
  });

  it('renders the unsaved graph when the builder sends it', async () => {
    const out = await S.preview(owner as never, 's1', { mode: 'email', nodeId: emailId, graph: edited }) as { variants: { A: { subject: string; text: string } } };
    expect(out.variants.A.subject).toBe('Edited Alex');
    expect(out.variants.A.text).toContain('Unsaved body');
  });

  it('refuses a malformed graph instead of rendering it', async () => {
    await expect(S.preview(owner as never, 's1', { mode: 'email', nodeId: emailId, graph: { nodes: 'x' } })).rejects.toThrow();
  });

  it('a test send uses the same unsaved content and goes only to the signed-in user', async () => {
    await S.test(owner as never, 's1', { nodeId: emailId, graph: edited });
    expect(m.gmailSend).toHaveBeenCalledWith(owner, expect.objectContaining({ to: 'o@x.test', subject: '[Test] Edited Alex' }));
  });
});
