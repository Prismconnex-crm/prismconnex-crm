'use client';

import { useCallback, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Copy, FlaskConical, History, Loader2, Pause, Play, Save, Settings2, Trash2 } from 'lucide-react';
import {
  isTriggerType, type AutomationGraph, type AutomationNode, type AutomationRuleDTO, type AutomationVersionDTO, type NodeType, type ReentryPolicy, type RuleInput,
} from '@/models/automation';
import { validateGraph, type GraphLike } from '@/lib/automation/graph';
import { PALETTE, defaultConfig, kindOf, labelOf, summarize } from '@/lib/automation/canvas';
import type { RunOutcome } from '@/lib/automation/interpreter';
import { FlowCanvas, type FlowCatalog } from './flow-canvas';
import { NodeInspector } from './node-inspector';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog, Field, StatusBadge, button, formatDate, input, primary, request, type Member, type WebhookOption, type SequenceOption } from './ui';

type Props = {
  rule: AutomationRuleDTO | null; draft: RuleInput; canManage: boolean; members: Member[]; webhooks: WebhookOption[]; sequences?: SequenceOption[];
  onSaved: (rule: AutomationRuleDTO) => void; onDeleted: () => void; onBack: () => void; notify: (message: string, tone?: 'ok' | 'error') => void;
};

export const AUTOMATION_CATALOG: FlowCatalog = {
  palette: PALETTE, groups: ['Triggers', 'Logic', 'Actions'], startGroup: 'Triggers', isStart: isTriggerType, kindOf,
  view: (node) => ({ kind: kindOf(node.type), label: labelOf(node.type), summary: summarize(node as AutomationNode) }),
  defaultConfig: (type) => defaultConfig(type as NodeType),
  emptyHint: 'Drag steps from the left onto the canvas, then connect them from the dot below each step.',
  validMessage: 'Workflow is valid and ready to activate',
};
const validateAutomation = (graph: GraphLike) => validateGraph(graph);

function Builder({ rule, draft, canManage, members, webhooks, sequences = [], onSaved, onDeleted, onBack, notify }: Props) {
  const [initialGraph, setInitialGraph] = useState<AutomationGraph>(draft.graph);
  const [canvasKey, setCanvasKey] = useState(0);
  const [graph, setGraph] = useState<AutomationGraph>(draft.graph);
  const [name, setName] = useState(draft.name);
  const [description, setDescription] = useState(draft.description ?? '');
  const [reentry, setReentry] = useState<ReentryPolicy>(draft.reentry);
  const [current, setCurrent] = useState<AutomationRuleDTO | null>(rule);
  const [showSettings, setShowSettings] = useState(false);
  const [clearSelection, setClearSelection] = useState(0);
  const [dirty, setDirty] = useState(!rule);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'delete' | 'pause'>(null);
  const [versions, setVersions] = useState<AutomationVersionDTO[] | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const readOnly = !canManage;

  const validation = useMemo(() => validateGraph(graph), [graph]);
  const touch = () => setDirty(true);
  const onGraphChange = useCallback((next: GraphLike, edited: boolean) => {
    setGraph(next as AutomationGraph);
    if (edited) setDirty(true);
  }, []);

  const payload = (): RuleInput => ({ name: name.trim() || 'Untitled automation', description: description.trim() || undefined, graph, reentry });

  async function save(): Promise<AutomationRuleDTO | null> {
    setBusy('save');
    try {
      const saved = current
        ? await request<AutomationRuleDTO>(`/api/automations/${current.id}`, { method: 'PATCH', body: JSON.stringify({ ...payload(), expectedRevision: current.revision }) })
        : await request<AutomationRuleDTO>('/api/automations', { method: 'POST', body: JSON.stringify(payload()) });
      setCurrent(saved); setDirty(false); onSaved(saved);
      notify(validation.valid ? 'Draft saved' : 'Draft saved — fix the highlighted steps before activating');
      return saved;
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); return null; }
    finally { setBusy(null); }
  }

  async function lifecycle(action: 'activate' | 'pause' | 'resume' | 'duplicate') {
    let target = current;
    if ((action === 'activate' || !target) && (dirty || !target)) target = await save();
    if (!target) return;
    setBusy(action);
    try {
      const result = await request<AutomationRuleDTO>(`/api/automations/${target.id}/actions`, { method: 'POST', body: JSON.stringify({ action, expectedRevision: target.revision }) });
      if (action === 'duplicate') { notify(`Created “${result.name}” as a draft`); onSaved(result); return; }
      setCurrent(result); onSaved(result);
      notify(action === 'activate' ? `Published version ${result.publishedVersion} — automation is active` : action === 'pause' ? 'Automation paused; queued runs are held' : 'Automation resumed');
    } catch (e) { notify(e instanceof Error ? e.message : 'Action failed', 'error'); }
    finally { setBusy(null); }
  }

  async function remove() {
    if (!current) { onBack(); return; }
    try { await request(`/api/automations/${current.id}`, { method: 'DELETE' }); notify('Automation deleted. Its history is kept.'); onDeleted(); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not delete', 'error'); }
  }

  async function openVersions() {
    if (!current) return;
    try { setVersions(await request<AutomationVersionDTO[]>(`/api/automations/${current.id}/versions`)); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not load versions', 'error'); }
  }

  async function restore(version: number) {
    if (!current) return;
    try {
      const restored = await request<AutomationRuleDTO>(`/api/automations/${current.id}/actions`, { method: 'POST', body: JSON.stringify({ action: 'restore', version, expectedRevision: current.revision }) });
      setInitialGraph(restored.graph); setGraph(restored.graph); setCanvasKey((k) => k + 1);
      setCurrent(restored); setDirty(false); setVersions(null); onSaved(restored);
      notify(`Version ${version} restored into the draft. Activate to publish it.`);
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not restore', 'error'); }
  }

  const status = current?.status ?? 'draft';

  return (
    <div className="flex h-[calc(100vh-170px)] min-h-[560px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#22304A] dark:bg-[#0E1729]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-[#22304A]">
        <button type="button" className={button} onClick={onBack} aria-label="Back to automations"><ArrowLeft className="h-4 w-4" /></button>
        <input className={`${input} max-w-[260px] font-semibold`} value={name} disabled={readOnly} onChange={(e) => { setName(e.target.value); touch(); }} aria-label="Automation name" />
        <StatusBadge status={status} />
        {current?.publishedVersion && <span className="text-[11px] text-slate-500">v{current.publishedVersion} live</span>}
        {dirty && <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">Unsaved changes</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" className={button} onClick={() => { setShowSettings((s) => !s); setClearSelection((n) => n + 1); }}><Settings2 className="h-4 w-4" /> Settings</button>
          {current && <button type="button" className={button} onClick={openVersions}><History className="h-4 w-4" /> Versions</button>}
          {canManage && <button type="button" className={button} disabled={!current || dirty} onClick={() => setTestOpen(true)} title={dirty ? 'Save first' : 'Simulate against a real lead'}><FlaskConical className="h-4 w-4" /> Test run</button>}
          {canManage && current && <button type="button" className={button} disabled={!!busy} onClick={() => lifecycle('duplicate')}><Copy className="h-4 w-4" /> Duplicate</button>}
          {canManage && <button type="button" className={button} disabled={!!busy || (!dirty && !!current)} onClick={save}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save draft</button>}
          {canManage && status === 'active' && <button type="button" className={button} disabled={!!busy} onClick={() => setConfirm('pause')}><Pause className="h-4 w-4" /> Pause</button>}
          {canManage && status === 'paused' && <button type="button" className={button} disabled={!!busy} onClick={() => lifecycle('resume')}><Play className="h-4 w-4" /> Resume</button>}
          {canManage && <button type="button" className={primary} disabled={!!busy || !validation.valid} onClick={() => lifecycle('activate')} title={validation.valid ? undefined : 'Fix the highlighted problems first'}>
            {busy === 'activate' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {status === 'active' ? 'Publish changes' : 'Activate'}
          </button>}
          {canManage && <button type="button" className={button} onClick={() => setConfirm('delete')} aria-label="Delete automation"><Trash2 className="h-4 w-4 text-red-500" /></button>}
        </div>
      </div>

      <FlowCanvas
        key={canvasKey} catalog={AUTOMATION_CATALOG} initialGraph={initialGraph} readOnly={readOnly} validate={validateAutomation}
        onChange={onGraphChange} clearSelection={clearSelection} onSelect={(id) => { if (id) setShowSettings(false); }}
        renderInspector={({ node, onChange, onDelete, onClose }) => (
          <NodeInspector node={node as AutomationNode} readOnly={readOnly} members={members} webhooks={webhooks} sequences={sequences}
            onChange={(config) => onChange(config)} onDelete={onDelete} onClose={onClose} />
        )}
        sidePanel={showSettings ? (
          <aside className="w-[320px] shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 p-4 dark:border-[#22304A]" aria-label="Automation settings">
            <h3 className="text-[14px] font-semibold text-slate-800 dark:text-slate-100">Automation settings</h3>
            <Field title="Description"><textarea className={`${input} min-h-[70px]`} disabled={readOnly} value={description} onChange={(e) => { setDescription(e.target.value); touch(); }} /></Field>
            <Field title="Re-enrollment" hint="How often the same lead may run through this automation.">
              <select className={input} disabled={readOnly} value={reentry.mode} onChange={(e) => { const mode = e.target.value as ReentryPolicy['mode']; setReentry(mode === 'cooldown' ? { mode, cooldownDays: reentry.cooldownDays ?? 30 } : { mode }); touch(); }}>
                <option value="once">Once per lead, ever</option>
                <option value="cooldown">Again after a cooldown</option>
                <option value="always">Every time the trigger fires</option>
              </select>
            </Field>
            {reentry.mode === 'cooldown' && (
              <Field title="Cooldown (days)"><input type="number" min={1} max={365} className={input} disabled={readOnly} value={String(reentry.cooldownDays ?? 30)} onChange={(e) => { setReentry({ mode: 'cooldown', cooldownDays: Math.max(1, Number(e.target.value) || 1) }); touch(); }} /></Field>
            )}
            <div className="rounded-lg bg-slate-50 p-3 text-[12px] text-slate-600 dark:bg-[#0B1424] dark:text-slate-400">
              <p><b>Runs on the server</b> every minute via the protected scheduler, whether or not anyone has this page open.</p>
              <p className="mt-1.5">Edits change the draft only. Running and waiting executions keep the version they started with until you publish.</p>
              <p className="mt-1.5">Rules triggered by other automations stop after 3 levels, and a rule never re-triggers itself for the same lead.</p>
              {current && <p className="mt-1.5">Created {formatDate(current.createdAt)} · last change {formatDate(current.updatedAt)}</p>}
            </div>
          </aside>
        ) : null}
      />

      <ConfirmDialog open={confirm === 'delete'} title="Delete this automation?" destructive confirm="Delete"
        body="Open and waiting executions are cancelled. Execution history is kept for auditing." onConfirm={remove} onClose={() => setConfirm(null)} />
      <ConfirmDialog open={confirm === 'pause'} title="Pause this automation?" confirm="Pause"
        body="New events are ignored and queued executions wait until you resume. Nothing is lost." onConfirm={() => lifecycle('pause')} onClose={() => setConfirm(null)} />

      <Dialog open={versions !== null} onOpenChange={(o) => { if (!o) setVersions(null); }}>
        <DialogContent className="max-w-md bg-white text-slate-800 dark:bg-[#111B2E] dark:text-slate-100">
          <DialogHeader><DialogTitle className="text-[16px]">Published versions</DialogTitle></DialogHeader>
          {versions?.length === 0 && <p className="text-[13px] text-slate-500">Nothing published yet. Activating publishes version 1.</p>}
          <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto">
            {versions?.map((v) => (
              <li key={v.version} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-[13px] dark:border-[#22304A]">
                <span><b>v{v.version}</b>{v.version === current?.publishedVersion && <span className="ml-2 text-[11px] text-emerald-600">live</span>}<span className="ml-2 text-slate-500">{formatDate(v.createdAt)} · {v.graph.nodes.length} steps</span></span>
                {canManage && <button type="button" className={button} onClick={() => restore(v.version)}>Restore</button>}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      {testOpen && current && <TestRunDialog ruleId={current.id} onClose={() => setTestOpen(false)} />}
    </div>
  );
}

type LeadOption = { id: string; fullName: string | null; companyName: string | null; status: string };

function TestRunDialog({ ruleId, onClose }: { ruleId: string; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [leads, setLeads] = useState<LeadOption[] | null>(null);
  const [result, setResult] = useState<RunOutcome | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function search() {
    setBusy(true); setError('');
    try { setLeads((await request<{ items: LeadOption[] }>(`/api/leads?q=${encodeURIComponent(query)}&limit=10`)).items.slice(0, 10)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not search leads'); }
    finally { setBusy(false); }
  }
  async function run(leadId: string) {
    setBusy(true); setError('');
    try { setResult(await request<RunOutcome>(`/api/automations/${ruleId}/test`, { method: 'POST', body: JSON.stringify({ leadId }) })); }
    catch (e) { setError(e instanceof Error ? e.message : 'Test run failed'); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg bg-white text-slate-800 dark:bg-[#111B2E] dark:text-slate-100">
        <DialogHeader><DialogTitle className="text-[16px]">Test run</DialogTitle></DialogHeader>
        <p className="text-[12px] text-slate-500">Runs the saved draft against a real lead with every action simulated. Nothing is sent, saved or changed. Waits are skipped.</p>
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <input className={input} placeholder="Search leads by name, email or company" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search leads" />
          <button type="submit" className={button} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Search'}</button>
        </form>
        {error && <p className="mt-2 text-[12px] text-red-600">{error}</p>}
        {leads && !result && (
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
            {leads.length === 0 && <li className="text-[13px] text-slate-500">No leads found.</li>}
            {leads.map((l) => (
              <li key={l.id}><button type="button" disabled={busy} onClick={() => run(l.id)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-[13px] hover:border-indigo-400 dark:border-[#22304A]">
                <b>{l.fullName || 'Unnamed lead'}</b> <span className="text-slate-500">{l.companyName ?? ''} · {l.status}</span>
              </button></li>
            ))}
          </ul>
        )}
        {result && (
          <div className="mt-3 space-y-2">
            <div className="flex items-center gap-2 text-[13px]">Result: <StatusBadge status={result.status === 'stopped' ? 'succeeded' : result.status} />{result.error && <span className="text-red-600">{result.error}</span>}</div>
            <ol className="space-y-1">
              {result.steps.map((s, i) => (
                <li key={i} className="rounded-lg bg-slate-50 px-3 py-1.5 text-[12px] dark:bg-[#0B1424]">
                  <span className="font-semibold">{i + 1}. {s.nodeType}</span> <StatusBadge status={s.status} /> <span className="text-slate-600 dark:text-slate-300">{s.message}</span>
                </li>
              ))}
              {result.steps.length === 0 && <li className="text-[12px] text-slate-500">The trigger has no steps after it.</li>}
            </ol>
            <button type="button" className={button} onClick={() => setResult(null)}>Test another lead</button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AutomationBuilder(props: Props) {
  return <Builder {...props} />;
}
