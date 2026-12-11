'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock, DatabaseZap, Loader2, PauseCircle, Plus, RefreshCw, Search, ShieldCheck, Workflow, XCircle, Zap } from 'lucide-react';
import type { AutomationOverviewDTO, AutomationRuleDTO, AutomationRuleSummary, ExecutionStatus, RuleInput } from '@/models/automation';
import { BLANK_RULE, labelOf, type Template } from '@/lib/automation/canvas';
import { TemplatesGallery } from '@/components/automation/templates-gallery';
import { ExecutionsPanel } from '@/components/automation/executions-panel';
import { RequestError, StatusBadge, button, card, formatDate, input, primary, request, type Member, type SequenceOption, type WebhookOption } from '@/components/automation/ui';

// React Flow measures the DOM, so the canvas is client-only.
const AutomationBuilder = dynamic(() => import('@/components/automation/automation-builder').then((m) => m.AutomationBuilder), {
  ssr: false,
  loading: () => <div className="flex h-[480px] items-center justify-center gap-2 text-[13px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading builder…</div>,
});

type Tab = 'overview' | 'builder' | 'templates' | 'executions';
type Open = { rule: AutomationRuleDTO | null; draft: RuleInput; key: string };
type Toast = { message: string; tone: 'ok' | 'error' } | null;

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'builder', label: 'Builder' },
  { id: 'templates', label: 'Templates' }, { id: 'executions', label: 'Executions' },
];

function Metric({ icon: Icon, label, value, tone = 'text-slate-800 dark:text-slate-100', hint }: { icon: typeof Zap; label: string; value: string | number; tone?: string; hint?: string }) {
  return (
    <div className={`${card} p-4`}>
      <div className="flex items-center gap-2 text-[12px] font-medium text-slate-500"><Icon className="h-4 w-4" aria-hidden /> {label}</div>
      <div className={`mt-1.5 text-[22px] font-semibold ${tone}`}>{value}</div>
      {hint && <div className="text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

export function AutomationSection() {
  const [data, setData] = useState<AutomationOverviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [setupRequired, setSetupRequired] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');
  const [execStatus, setExecStatus] = useState<ExecutionStatus | ''>('');
  const [open, setOpen] = useState<Open | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookOption[]>([]);
  const [sequences, setSequences] = useState<SequenceOption[]>([]);
  const [toast, setToast] = useState<Toast>(null);

  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => setToast({ message, tone }), []);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 5000); return () => window.clearTimeout(t); }, [toast]);

  const refresh = useCallback(async () => {
    try { setData(await request<AutomationOverviewDTO>('/api/automations')); setError(''); setSetupRequired(false); }
    catch (e) {
      if (e instanceof RequestError && e.setupRequired) setSetupRequired(true);
      else setError(e instanceof Error ? e.message : 'Could not load automations');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('tab');
    if (t && TABS.some((x) => x.id === t)) setTab(t as Tab);
    const s = params.get('status');
    if (s) setExecStatus(s as ExecutionStatus);
    void refresh();
    request<{ members: Member[] }>('/api/workspace/members').then((r) => setMembers(r.members)).catch(() => undefined);
    request<{ endpoints: WebhookOption[] }>('/api/integrations/webhooks').then((r) => setWebhooks(r.endpoints ?? [])).catch(() => undefined);
    request<{ sequences: { id: string; name: string; status: string; config?: { mode?: string } }[] }>('/api/sequences')
      .then((r) => setSequences((r.sequences ?? []).filter((s) => s.config?.mode === 'graph').map(({ id, name, status }) => ({ id, name, status }))))
      .catch(() => undefined);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const rules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.rules ?? []).filter((r) => (!statusFilter || r.status === statusFilter) && (!q || `${r.name} ${r.description ?? ''} ${labelOf(r.trigger)}`.toLowerCase().includes(q)));
  }, [data, search, statusFilter]);

  const openRule = (rule: AutomationRuleDTO) => {
    setOpen({ rule, draft: { name: rule.name, description: rule.description ?? undefined, graph: rule.graph, reentry: rule.reentry }, key: `${rule.id}:${rule.revision}` });
    setTab('builder');
  };
  const openDraft = (draft: RuleInput) => { setOpen({ rule: null, draft, key: `new:${Date.now()}` }); setTab('builder'); };
  const useTemplate = (t: Template) => openDraft(t.build());

  if (setupRequired) {
    return (
      <div className={`${card} mx-auto mt-6 max-w-2xl p-8 text-center`}>
        <DatabaseZap className="mx-auto h-10 w-10 text-amber-500" aria-hidden />
        <h2 className="mt-3 text-[18px] font-semibold text-slate-800 dark:text-slate-100">Automation needs a database update</h2>
        <p className="mt-2 text-[13px] text-slate-600 dark:text-slate-400">
          The automation tables have not been created yet. An administrator needs to apply the migration <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">20261211200000_automation_engine</code>.
          Existing lead notifications keep working until then.
        </p>
        <button type="button" className={`${button} mt-4`} onClick={() => { setLoading(true); void refresh(); }}><RefreshCw className="h-4 w-4" /> Check again</button>
      </div>
    );
  }

  const stats = data?.stats;
  const canManage = data?.canManage ?? false;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-[22px] font-semibold text-slate-900 dark:text-white"><Workflow className="h-5 w-5 text-indigo-500" /> Automation</h1>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">Trigger → condition → action workflows that run on the server, even when nobody has this page open.</p>
        </div>
        {canManage && (
          <div className="flex gap-2">
            <button type="button" className={button} onClick={() => setTab('templates')}>Browse templates</button>
            <button type="button" className={primary} onClick={() => openDraft(BLANK_RULE())}><Plus className="h-4 w-4" /> New automation</button>
          </div>
        )}
      </header>

      <nav className="flex gap-1 border-b border-slate-200 dark:border-[#22304A]" role="tablist" aria-label="Automation sections">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-medium ${tab === t.id ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
            {t.label}
            {t.id === 'executions' && (stats?.awaiting_approval ?? 0) > 0 && <span className="ml-1.5 rounded-full bg-violet-600 px-1.5 text-[10px] text-white">{stats!.awaiting_approval}</span>}
          </button>
        ))}
      </nav>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <AlertTriangle className="h-4 w-4" /> {error}
          <button type="button" className="ml-auto underline" onClick={() => void refresh()}>Retry</button>
        </div>
      )}

      {tab === 'overview' && (
        loading && !data ? (
          <div className="flex items-center gap-2 p-8 text-[13px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading automations…</div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <Metric icon={Zap} label="Active automations" value={data?.activeRules ?? 0} />
              <Metric icon={CheckCircle2} label="Succeeded" value={stats?.succeeded ?? 0} tone="text-emerald-600 dark:text-emerald-400" />
              <Metric icon={XCircle} label="Failed" value={stats?.failed ?? 0} tone={(stats?.failed ?? 0) > 0 ? 'text-red-600 dark:text-red-400' : undefined} />
              <Metric icon={Clock} label="Waiting / queued" value={(stats?.waiting ?? 0) + (stats?.pending ?? 0) + (stats?.running ?? 0)} />
              <Metric icon={ShieldCheck} label="Awaiting approval" value={stats?.awaiting_approval ?? 0} tone={(stats?.awaiting_approval ?? 0) > 0 ? 'text-violet-600 dark:text-violet-400' : undefined} />
              <Metric icon={Activity} label="Success rate" value={stats?.successRate == null ? '—' : `${stats.successRate}%`} hint={stats?.successRate == null ? 'No finished runs yet' : 'Succeeded ÷ (succeeded + failed)'} />
            </div>

            <div className={card}>
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 dark:border-[#22304A]">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" aria-hidden />
                  <input className={`${input} pl-8`} placeholder="Search automations" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search automations" />
                </div>
                <select className={`${input} w-auto`} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
                  <option value="">All statuses</option><option value="active">Active</option><option value="paused">Paused</option><option value="draft">Draft</option>
                </select>
              </div>
              {rules.length === 0 ? (
                <div className="p-10 text-center">
                  <Workflow className="mx-auto h-8 w-8 text-slate-300" aria-hidden />
                  <p className="mt-2 text-[14px] font-medium text-slate-700 dark:text-slate-200">{data?.rules.length ? 'No automations match your filters' : 'No automations yet'}</p>
                  <p className="mt-1 text-[13px] text-slate-500">{canManage ? 'Start from a template or build one from scratch.' : 'An administrator can create automations for this workspace.'}</p>
                  {canManage && !data?.rules.length && <button type="button" className={`${primary} mt-4`} onClick={() => setTab('templates')}>Browse templates</button>}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead className="text-[11px] uppercase tracking-wide text-slate-500">
                      <tr className="border-b border-slate-100 dark:border-[#22304A]">
                        <th className="px-4 py-2 font-semibold">Automation</th><th className="px-4 py-2 font-semibold">Trigger</th><th className="px-4 py-2 font-semibold">Status</th>
                        <th className="px-4 py-2 font-semibold">Version</th><th className="px-4 py-2 font-semibold">Last success</th><th className="px-4 py-2 font-semibold">Next run</th><th />
                      </tr>
                    </thead>
                    <tbody>
                      {rules.map((r: AutomationRuleSummary) => (
                        <tr key={r.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50 dark:border-[#22304A] dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2.5"><button type="button" className="font-medium text-slate-800 hover:text-indigo-600 dark:text-slate-100" onClick={() => openRule(r)}>{r.name}</button>
                            {r.description && <div className="max-w-[320px] truncate text-[12px] text-slate-500">{r.description}</div>}</td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{labelOf(r.trigger)}</td>
                          <td className="px-4 py-2.5"><StatusBadge status={r.status} /></td>
                          <td className="px-4 py-2.5 text-slate-500">{r.publishedVersion ? `v${r.publishedVersion}` : '—'}</td>
                          <td className="px-4 py-2.5 text-slate-500">{formatDate(r.lastSuccessAt)}</td>
                          <td className="px-4 py-2.5 text-slate-500">{r.status === 'paused' ? <span className="inline-flex items-center gap-1"><PauseCircle className="h-3.5 w-3.5" /> Paused</span> : formatDate(r.nextRunAt)}</td>
                          <td className="px-4 py-2.5 text-right"><button type="button" className={button} onClick={() => openRule(r)}>{canManage ? 'Edit' : 'View'}</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <p className="text-[12px] text-slate-500">
              Next run shows the next scheduled occurrence or the earliest waiting step. Automations run when the protected scheduler calls <code>/api/automations/dispatch</code>
              {' '}(locally: <code>npm run cron:dispatch -- --automations</code>).
            </p>
          </>
        )
      )}

      {tab === 'builder' && (open ? (
        <AutomationBuilder key={open.key} rule={open.rule} draft={open.draft} canManage={canManage} members={members} webhooks={webhooks} sequences={sequences} notify={notify}
          onSaved={(saved) => { setOpen((o) => (o ? { ...o, rule: saved } : o)); void refresh(); }}
          onDeleted={() => { setOpen(null); setTab('overview'); void refresh(); }}
          onBack={() => { setTab('overview'); void refresh(); }} />
      ) : (
        <div className={`${card} p-10 text-center`}>
          <Workflow className="mx-auto h-8 w-8 text-slate-300" aria-hidden />
          <p className="mt-2 text-[14px] font-medium text-slate-700 dark:text-slate-200">Open an automation to edit its workflow</p>
          <p className="mt-1 text-[13px] text-slate-500">Choose one from Overview, start from a template, or begin with a blank canvas.</p>
          {canManage && <button type="button" className={`${primary} mt-4`} onClick={() => openDraft(BLANK_RULE())}><Plus className="h-4 w-4" /> Blank automation</button>}
        </div>
      ))}

      {tab === 'templates' && <TemplatesGallery canManage={canManage} onUse={useTemplate} />}

      {tab === 'executions' && (
        <ExecutionsPanel key={execStatus} rules={data?.rules ?? []} canManage={canManage} initialStatus={execStatus} notify={notify} onChanged={() => void refresh()} />
      )}

      {toast && (
        <div role="status" aria-live="polite" className={`fixed bottom-5 right-5 z-[120] max-w-sm rounded-lg px-4 py-2.5 text-[13px] text-white shadow-lg ${toast.tone === 'error' ? 'bg-red-600' : 'bg-slate-900 dark:bg-slate-700'}`}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
