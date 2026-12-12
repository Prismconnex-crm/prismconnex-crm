'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Archive, ArchiveRestore, ArrowLeft, CheckCircle2, Copy, Eye, History, Loader2, Pause, Play, Save, Settings2, Trash2 } from 'lucide-react';
import type { GraphLike, GraphNodeLike } from '@/lib/automation/graph';
import { validateSequenceGraph } from '@/lib/sequences/graph';
import {
  SEQUENCE_GROUPS, SEQUENCE_PALETTE, sequenceDefaultConfig, sequenceIcon, sequenceKindOf, sequenceLabelOf, sequenceSummary,
} from '@/lib/sequences/canvas';
import { LEAD_STATUS_OPTIONS } from '@/models/automation';
import {
  SEQUENCE_START, isSequenceStart, type GraphSequenceConfig, type SequenceGraph, type SequenceGraphSettings, type SequenceVersionDTO, type StepLogDTO,
} from '@/models/sequence-graph';
import type { SenderOption, SequenceProvider } from '@/models/sequence';
import { FlowCanvas, type FlowCatalog } from '@/components/automation/flow-canvas';
import { ConfirmDialog, Field, RequestError, StatusBadge, button, card, formatDate, input, primary, request, type Member } from '@/components/automation/ui';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SequenceNodeInspector } from './sequence-node-inspector';
import { SequenceRecipientsPanel, type GraphRecipientRow } from './sequence-recipients-panel';
import { SequencePreviewDialog } from './sequence-preview-dialog';
import { SequenceAnalyticsPanel } from './sequence-analytics-panel';
import { SequenceEventPicker } from './sequence-event-picker';

export type GraphDetail = {
  sequence: { id: string; name: string; status: string; config: GraphSequenceConfig };
  recipients: GraphRecipientRow[];
  activity: (StepLogDTO & { email: string })[];
  versions: SequenceVersionDTO[];
  canManage: boolean;
};

export const SEQUENCE_CATALOG: FlowCatalog = {
  palette: SEQUENCE_PALETTE, groups: SEQUENCE_GROUPS, startGroup: 'Start', isStart: isSequenceStart, kindOf: sequenceKindOf,
  view: (node: GraphNodeLike) => ({
    kind: sequenceKindOf(node.type), label: sequenceLabelOf(node.type), summary: sequenceSummary(node),
    kindLabel: node.type === SEQUENCE_START ? 'start' : sequenceKindOf(node.type) === 'action' ? 'step' : undefined,
    icon: sequenceIcon(node.type),
  }),
  defaultConfig: sequenceDefaultConfig,
  emptyHint: 'Drag steps from the left, then connect them from the dot below each step.',
  validMessage: 'Sequence is valid and ready to activate',
};
const PROVIDERS: Record<SequenceProvider, string> = { gmail: 'Gmail', outlook: 'Outlook Mail', microsoft365: 'Microsoft 365' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
type Tab = 'Builder' | 'Recipients' | 'Activity' | 'Analytics';

type Props = {
  id: string; senders: SenderOption[]; dispatcherEnabled: boolean; unsubscribeConfigured: boolean;
  onBack: () => void; onChanged: () => void; onOpen: (id: string) => void;
};

export function SequenceGraphEditor({ id, senders, dispatcherEnabled, unsubscribeConfigured, onBack, onChanged, onOpen }: Props) {
  const [detail, setDetail] = useState<GraphDetail | null>(null);
  const [config, setConfig] = useState<GraphSequenceConfig | null>(null);
  const [graph, setGraph] = useState<SequenceGraph | null>(null);
  const [canvasKey, setCanvasKey] = useState(0);
  const [tab, setTab] = useState<Tab>('Builder');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [clearSelection, setClearSelection] = useState(0);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | 'delete' | 'pause' | 'archive'>(null);
  const [previewNode, setPreviewNode] = useState<string | null | undefined>(undefined);
  const [members, setMembers] = useState<Member[]>([]);

  const notify = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => setMessage({ text, tone }), []);
  const load = useCallback(async (resetCanvas = true) => {
    const data = await request<GraphDetail>(`/api/sequences/graph/${id}`);
    setDetail(data);
    setConfig(data.sequence.config);
    if (resetCanvas) { setGraph(data.sequence.config.graph); setCanvasKey((k) => k + 1); }
    setDirty(false);
    return data;
  }, [id]);

  useEffect(() => {
    load().catch((e) => notify(e instanceof Error ? e.message : 'Could not load the sequence', 'error'));
    request<{ members: Member[] }>('/api/workspace/members').then((r) => setMembers(r.members)).catch(() => undefined);
  }, [load, notify]);

  const onGraphChange = useCallback((next: GraphLike, edited: boolean) => {
    setGraph(next as SequenceGraph);
    if (edited) setDirty(true);
  }, []);
  const hasEvent = Boolean(config?.event);
  const validate = useCallback((g: GraphLike) => validateSequenceGraph(g as SequenceGraph, { hasEvent }), [hasEvent]);
  const validation = useMemo(() => (graph ? validate(graph) : { valid: false, errors: [] }), [graph, validate]);
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  if (!detail || !config || !graph) {
    return (
      <div className={`${card} flex items-center gap-2 p-8 text-[13px] text-slate-500`}>
        {message?.tone === 'error' ? <span className="text-red-600">{message.text}</span> : <><Loader2 className="h-4 w-4 animate-spin" /> Loading sequence…</>}
      </div>
    );
  }

  const status = detail.sequence.status;
  const canManage = detail.canManage;
  const archived = status === 'archived';
  const readOnly = !canManage || archived;
  const patch = (p: Partial<GraphSequenceConfig>) => { setConfig({ ...config, ...p }); setDirty(true); };
  const setSettings = (p: Partial<SequenceGraphSettings>) => patch({ settings: { ...config.settings, ...p } });

  async function save(): Promise<GraphSequenceConfig | null> {
    setBusy('save');
    try {
      const { ownerId: _o, revision, publishedVersion: _p, senderEmail: _s, connectionId: _c, launchedAt: _l, pauseReason: _r, archivedFrom: _a, ...draft } = config!;
      void _o; void _p; void _s; void _c; void _l; void _r; void _a;
      await request(`/api/sequences/graph/${id}`, { method: 'PATCH', body: JSON.stringify({ ...draft, graph, recipients: draft.recipients ?? [], expectedRevision: revision }) });
      const fresh = await load(false);
      notify(validation.valid ? 'Draft saved' : 'Draft saved. Fix the highlighted steps before activating.');
      onChanged();
      return fresh.sequence.config;
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); return null; }
    finally { setBusy(null); }
  }

  async function act(action: 'activate' | 'publish' | 'pause' | 'resume' | 'duplicate' | 'archive' | 'unarchive') {
    let revision = config!.revision;
    if ((action === 'activate' || action === 'publish') && dirty) {
      const saved = await save();
      if (!saved) return;
      revision = saved.revision;
    }
    setBusy(action); setProblems([]);
    try {
      const result = await request<{ version?: number; added?: number; skipped?: { email: string; reason: string }[]; id?: string; name?: string } | null>(
        `/api/sequences/graph/${id}/actions`, { method: 'POST', body: JSON.stringify({ action, expectedRevision: revision }) });
      if (action === 'duplicate' && result?.id) { notify(`Created “${result.name}” as a draft`); onChanged(); onOpen(result.id); return; }
      await load(false);
      onChanged();
      if (action === 'activate') notify(`Version ${result?.version} is live. ${result?.added ?? 0} recipient(s) enrolled${result?.skipped?.length ? `, ${result.skipped.length} skipped` : ''}.`);
      else if (action === 'publish') notify(`Version ${result?.version} published. New enrollments use it; people already in the sequence keep their version.`);
      else notify({ pause: 'Sequence paused. Nothing is sent until you resume.', resume: 'Sequence resumed', archive: 'Sequence archived. Everyone still in it was stopped.', unarchive: 'Sequence restored from the archive.' }[action as 'pause'] ?? 'Done');
    } catch (e) {
      const details = e instanceof RequestError ? (e.details as { errors?: { message: string }[] } | undefined) : undefined;
      if (details?.errors?.length) setProblems(details.errors.map((x) => x.message));
      notify(e instanceof Error ? e.message : 'Action failed', 'error');
    } finally { setBusy(null); }
  }

  async function restore(version: number) {
    setBusy('restore');
    try {
      await request(`/api/sequences/graph/${id}/actions`, { method: 'POST', body: JSON.stringify({ action: 'restore', version, expectedRevision: config!.revision }) });
      await load(true);
      setVersionsOpen(false);
      notify(`Version ${version} restored into the draft. Publish to make it live.`);
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not restore', 'error'); }
    finally { setBusy(null); }
  }

  async function remove() {
    try { await request(`/api/sequences/graph/${id}`, { method: 'DELETE' }); onChanged(); onBack(); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not delete', 'error'); }
  }

  const sender = senders.find((s) => s.provider === config.provider);
  const settingsPanel = (
    <aside className="w-[330px] shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 p-4 dark:border-[#22304A]" aria-label="Sequence settings">
      <h3 className="text-[14px] font-semibold text-slate-800 dark:text-slate-100">Sending</h3>
      <Field title="Mailbox" hint={status === 'draft' ? (sender?.ready ? `Sends from ${sender.email}` : 'Connect this mailbox in Integrations with read and send access.') : `Pinned at launch: ${config.senderEmail ?? '—'}`}>
        <select className={input} disabled={readOnly || status !== 'draft'} value={config.provider} onChange={(e) => patch({ provider: e.target.value as SequenceProvider })}>
          {(Object.keys(PROVIDERS) as SequenceProvider[]).map((p) => <option key={p} value={p}>{PROVIDERS[p]}</option>)}
        </select>
      </Field>
      <Field title="Event name" hint="Fills {{EventName}} when the lead has no event."><input className={input} disabled={readOnly} value={config.eventName} onChange={(e) => patch({ eventName: e.target.value })} /></Field>
      <Field title="Timezone"><input className={input} disabled={readOnly} value={config.timezone} onChange={(e) => patch({ timezone: e.target.value })} /></Field>
      <div className="flex gap-2">
        <Field title="From hour"><input type="number" min={0} max={23} className={input} disabled={readOnly} value={config.startHour} onChange={(e) => patch({ startHour: Math.min(23, Math.max(0, Number(e.target.value) || 0)) })} /></Field>
        <Field title="To hour"><input type="number" min={1} max={24} className={input} disabled={readOnly} value={config.endHour} onChange={(e) => patch({ endHour: Math.min(24, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
      </div>
      <Field title="Sending days">
        <div className="flex flex-wrap gap-1">
          {DAYS.map((d, i) => (
            <button key={d} type="button" disabled={readOnly} onClick={() => patch({ weekdays: config.weekdays.includes(i) ? config.weekdays.filter((x) => x !== i) : [...config.weekdays, i].sort() })}
              className={`rounded-md border px-2 py-1 text-[12px] ${config.weekdays.includes(i) ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200' : 'border-slate-200 text-slate-500 dark:border-[#334155]'}`}>{d}</button>
          ))}
        </div>
      </Field>
      <Field title="Daily limit for this mailbox" hint="Shared with your other sequences (rolling 24 hours)."><input type="number" min={1} max={500} className={input} disabled={readOnly} value={config.dailyLimit} onChange={(e) => patch({ dailyLimit: Math.min(500, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
      <Field title="Minimum minutes between emails" hint="Spreads sends out; 0 sends as fast as the scheduler allows."><input type="number" min={0} max={240} className={input} disabled={readOnly} value={config.minGapMinutes ?? 0} onChange={(e) => patch({ minGapMinutes: Math.min(240, Math.max(0, Math.trunc(Number(e.target.value)) || 0)) })} /></Field>
      <Field title="Sender name" hint={config.provider === 'gmail' ? 'Shown as the From name. Blank uses your Google account name.' : 'Microsoft sends with the mailbox display name; this is not used.'}>
        <input className={input} disabled={readOnly || config.provider !== 'gmail'} maxLength={100} value={config.senderName ?? ''} onChange={(e) => patch({ senderName: e.target.value.replace(/["<>\r\n]/g, '') })} />
      </Field>
      <Field title="Reply-to address (optional)"><input type="email" className={input} disabled={readOnly} value={config.replyTo ?? ''} placeholder="Replies go to the sending mailbox" onChange={(e) => patch({ replyTo: e.target.value.trim() })} /></Field>
      <Field title="Meeting link (optional)" hint="Fills {{MeetingLink}}. Must start with https://"><input className={input} disabled={readOnly} value={config.meetingLink ?? ''} placeholder="https://cal.example.com/you" onChange={(e) => patch({ meetingLink: e.target.value.trim() })} /></Field>

      <h3 className="pt-2 text-[14px] font-semibold text-slate-800 dark:text-slate-100">Event</h3>
      <SequenceEventPicker value={config.event ?? null} disabled={readOnly} onChange={(event) => patch({ event, ...(event ? { eventName: event.name } : {}) })} />

      <h3 className="pt-2 text-[14px] font-semibold text-slate-800 dark:text-slate-100">Stopping and enrollment</h3>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" disabled={readOnly} checked={config.settings.stopOnReply} onChange={(e) => setSettings({ stopOnReply: e.target.checked })} />
        <span>Stop when the prospect replies<span className="block text-[12px] text-slate-500">Off: the workflow decides, using an If / else on <i>Replied</i>.</span></span></label>
      <Field title="Stop when the lead becomes">
        <div className="flex flex-wrap gap-1">
          {LEAD_STATUS_OPTIONS.map((s) => (
            <button key={s} type="button" disabled={readOnly} onClick={() => setSettings({ stopOnStatuses: config.settings.stopOnStatuses.includes(s) ? config.settings.stopOnStatuses.filter((x) => x !== s) : [...config.settings.stopOnStatuses, s] })}
              className={`rounded-md border px-2 py-0.5 text-[11px] ${config.settings.stopOnStatuses.includes(s) ? 'border-red-400 bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300' : 'border-slate-200 text-slate-500 dark:border-[#334155]'}`}>{s}</button>
          ))}
        </div>
      </Field>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" disabled={readOnly} checked={config.settings.stopOnMeeting} onChange={(e) => setSettings({ stopOnMeeting: e.target.checked })} />
        <span>Stop when a meeting is booked<span className="block text-[12px] text-slate-500">Checks your connected calendar for an event with this person.</span></span></label>
      <Field title="Out-of-office replies" hint="Detected from auto-reply headers and common subjects.">
        <select className={input} disabled={readOnly} value={config.settings.autoReplies} onChange={(e) => setSettings({ autoReplies: e.target.value as 'stop' | 'continue' })}>
          <option value="stop">Treat as a reply (stop)</option><option value="continue">Ignore and keep going</option>
        </select>
      </Field>
      <Field title="Hard bounces" hint={config.provider === 'gmail' ? 'Found from bounce notices in the Gmail mailbox.' : 'Outlook / Microsoft 365 bounces cannot be read reliably, so they are not acted on.'}>
        <select className={input} disabled={readOnly} value={config.settings.bounce} onChange={(e) => setSettings({ bounce: e.target.value as 'stop' | 'suppress' })}>
          <option value="suppress">Stop and suppress the address workspace-wide</option><option value="stop">Stop this sequence only</option>
        </select>
      </Field>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" disabled={readOnly} checked={config.settings.unsubscribeLink} onChange={(e) => setSettings({ unsubscribeLink: e.target.checked })} />
        <span>Add an unsubscribe link<span className="block text-[12px] text-slate-500">{unsubscribeConfigured ? 'One click suppresses the address in this workspace.' : 'Not configured on the server (APP_URL and SEQUENCE_UNSUBSCRIBE_SECRET); a “reply to stop” line is used instead.'}</span></span></label>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" disabled={readOnly} checked={config.settings.exclusive} onChange={(e) => setSettings({ exclusive: e.target.checked })} />
        <span>Skip people already in another active sequence</span></label>
      <Field title="Re-enrollment" hint="Replied or suppressed people are never re-enrolled.">
        <select className={input} disabled={readOnly} value={config.settings.reenroll.mode} onChange={(e) => setSettings({ reenroll: e.target.value === 'never' ? { mode: 'never' } : { mode: 'after_days', days: 30 } })}>
          <option value="never">Never</option><option value="after_days">Again after a number of days</option>
        </select>
      </Field>
      {config.settings.reenroll.mode === 'after_days' && (
        <Field title="Days after their last run ended"><input type="number" min={1} max={365} className={input} disabled={readOnly} value={config.settings.reenroll.days} onChange={(e) => setSettings({ reenroll: { mode: 'after_days', days: Math.min(365, Math.max(1, Number(e.target.value) || 1)) } })} /></Field>
      )}
      <h3 className="pt-2 text-[14px] font-semibold text-slate-800 dark:text-slate-100">Notifications</h3>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" disabled={readOnly} checked={config.settings.notifyOnReply} onChange={(e) => setSettings({ notifyOnReply: e.target.checked })} /><span>Notify me when someone replies or books a meeting</span></label>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" disabled={readOnly} checked={config.settings.notifyOnReview} onChange={(e) => setSettings({ notifyOnReview: e.target.checked })} /><span>Notify me when a step needs review</span></label>
      {status !== 'draft' && <p className="rounded-lg bg-slate-50 p-2 text-[12px] text-slate-600 dark:bg-[#0B1424] dark:text-slate-400">Stopping, bounce and notification settings apply from the next published version. Sending hours, limits and the event date apply at once after you save.</p>}
    </aside>
  );

  return (
    <div className="space-y-3">
      <div className={`${card} flex flex-wrap items-center gap-2 px-3 py-2`}>
        <button type="button" className={button} onClick={onBack} aria-label="Back to sequences"><ArrowLeft className="h-4 w-4" /></button>
        <input className={`${input} max-w-[260px] font-semibold`} disabled={readOnly} value={config.name} onChange={(e) => patch({ name: e.target.value })} aria-label="Sequence name" />
        <StatusBadge status={status} />
        {config.publishedVersion && <span className="text-[11px] text-slate-500">v{config.publishedVersion} live</span>}
        {dirty && <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">Unsaved changes</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" className={button} onClick={() => { setTab('Builder'); setShowSettings((s) => !s); setClearSelection((n) => n + 1); }}><Settings2 className="h-4 w-4" /> Settings</button>
          <button type="button" className={button} onClick={() => setPreviewNode(null)}><Eye className="h-4 w-4" /> Preview</button>
          <button type="button" className={button} onClick={() => setVersionsOpen(true)}><History className="h-4 w-4" /> Versions</button>
          {canManage && <button type="button" className={button} disabled={!!busy} onClick={() => act('duplicate')}><Copy className="h-4 w-4" /> Duplicate</button>}
          {canManage && !archived && <button type="button" className={button} disabled={!!busy || !dirty} onClick={() => void save()}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save draft</button>}
          {canManage && status === 'active' && <button type="button" className={button} disabled={!!busy} onClick={() => setConfirm('pause')}><Pause className="h-4 w-4" /> Pause</button>}
          {canManage && status === 'paused' && <button type="button" className={button} disabled={!!busy} onClick={() => act('resume')}><Play className="h-4 w-4" /> Resume</button>}
          {canManage && archived && <button type="button" className={button} disabled={!!busy} onClick={() => act('unarchive')}><ArchiveRestore className="h-4 w-4" /> Unarchive</button>}
          {canManage && !archived && status !== 'draft' && <button type="button" className={button} disabled={!!busy} onClick={() => setConfirm('archive')}><Archive className="h-4 w-4" /> Archive</button>}
          {canManage && !archived && (
            <button type="button" className={primary} disabled={!!busy || !validation.valid || (status === 'draft' && !dispatcherEnabled)} onClick={() => act(status === 'draft' ? 'activate' : 'publish')}
              title={!validation.valid ? 'Fix the highlighted problems first' : status === 'draft' && !dispatcherEnabled ? 'The sequence dispatcher is not enabled on the server yet' : undefined}>
              {busy === 'activate' || busy === 'publish' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {status === 'draft' ? 'Activate' : 'Publish changes'}
            </button>
          )}
          {canManage && <button type="button" className={button} onClick={() => setConfirm('delete')} aria-label="Delete sequence"><Trash2 className="h-4 w-4 text-red-500" /></button>}
        </div>
      </div>

      {status === 'paused' && config.pauseReason && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span><b>Paused automatically:</b> {config.pauseReason} <a href="/app/integrations" className="underline">Open Integrations</a></span>
        </div>
      )}
      {archived && <div className="rounded-lg bg-slate-100 px-3 py-2 text-[13px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">This sequence is archived and read-only. Unarchive it to edit; live sequences come back paused.</div>}
      {status === 'draft' && !dispatcherEnabled && <div className="rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">Scheduled sending is not enabled on this server, so this draft cannot be activated yet. You can still build, preview and send tests to yourself.</div>}
      {message && (
        <div role={message.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-[13px] ${message.tone === 'error' ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300'}`}>
          {message.text}
          {problems.length > 0 && <ul className="mt-1 list-disc pl-5">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
          <button type="button" className="ml-2 underline" onClick={() => { setMessage(null); setProblems([]); }}>Dismiss</button>
        </div>
      )}

      <nav className="flex gap-1 border-b border-slate-200 dark:border-[#22304A]" role="tablist" aria-label="Sequence sections">
        {(['Builder', 'Recipients', 'Activity', 'Analytics'] as Tab[]).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-medium ${tab === t ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
            {t}
          </button>
        ))}
      </nav>

      {tab === 'Builder' && (
        <div className="flex h-[calc(100vh-300px)] min-h-[520px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#22304A] dark:bg-[#0E1729]">
          <FlowCanvas
            key={canvasKey} catalog={SEQUENCE_CATALOG} initialGraph={graph} readOnly={readOnly} validate={validate}
            onChange={onGraphChange} clearSelection={clearSelection} onSelect={(nodeId) => { if (nodeId) setShowSettings(false); }}
            renderInspector={(args) => <SequenceNodeInspector {...args} readOnly={readOnly} members={members} hasEvent={hasEvent} onPreview={(nodeId) => setPreviewNode(nodeId)} />}
            sidePanel={showSettings ? settingsPanel : null}
          />
        </div>
      )}

      {tab === 'Recipients' && (
        <SequenceRecipientsPanel
          sequenceId={id} status={status} canManage={canManage && !archived} graph={graph}
          draftRecipients={config.recipients ?? []} onDraftRecipients={(recipients) => patch({ recipients })}
          revision={config.revision} dirty={dirty}
          onChanged={() => { if (!dirty) void load(false); onChanged(); }} notify={notify}
        />
      )}

      {tab === 'Activity' && (
        <div className={card}>
          {detail.activity.length === 0 ? (
            <p className="p-6 text-center text-[13px] text-slate-500">No activity yet. Steps appear here as recipients move through the sequence.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#22304A]">
              {detail.activity.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                  <StatusBadge status={a.status} />
                  <span className="font-medium text-slate-800 dark:text-slate-100">{sequenceLabelOf(a.nodeType)}</span>
                  <span className="text-slate-500">{a.email}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-400">{a.message}</span>
                  <span className="text-[12px] text-slate-400">{formatDate(a.updatedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <ConfirmDialog open={confirm === 'delete'} title="Delete this sequence?" destructive confirm="Delete"
        body="Everyone still in the sequence is stopped and nothing more is sent. Their history is kept." onConfirm={remove} onClose={() => setConfirm(null)} />
      {tab === 'Analytics' && <SequenceAnalyticsPanel sequenceId={id} graph={graph} />}

      <SequencePreviewDialog open={previewNode !== undefined} onClose={() => setPreviewNode(undefined)} sequenceId={id} graph={graph}
        canManage={canManage} initialNodeId={previewNode ?? null} dirty={dirty} onSave={save} />
      <ConfirmDialog open={confirm === 'archive'} title="Archive this sequence?" confirm="Archive"
        body="Everyone still in it is stopped and nothing more is sent. The sequence, its versions and history are kept, and it is hidden from the main list." onConfirm={() => act('archive')} onClose={() => setConfirm(null)} />
      <ConfirmDialog open={confirm === 'pause'} title="Pause this sequence?" confirm="Pause"
        body="Nothing is sent and no tasks are created until you resume. Recipients keep their place." onConfirm={() => act('pause')} onClose={() => setConfirm(null)} />

      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="max-w-md bg-white text-slate-800 dark:bg-[#111B2E] dark:text-slate-100">
          <DialogHeader><DialogTitle className="text-[16px]">Published versions</DialogTitle></DialogHeader>
          {detail.versions.length === 0 && <p className="text-[13px] text-slate-500">Nothing published yet. Activating publishes version 1.</p>}
          <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto">
            {detail.versions.map((v) => (
              <li key={v.version} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-[13px] dark:border-[#22304A]">
                <span><b>v{v.version}</b>{v.version === config.publishedVersion && <span className="ml-2 text-[11px] text-emerald-600">live</span>}<span className="ml-2 text-slate-500">{formatDate(v.publishedAt)} · {v.graph.nodes.length} steps</span></span>
                {canManage && <button type="button" className={button} disabled={!!busy} onClick={() => restore(v.version)}>Restore</button>}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
