'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, Clock, Pause, Play, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import { AUTOMATION_TEMPLATES, type AutomationInput, type AutomationOverview, type AutomationRule, type AutomationTrigger } from '@/models/automation';
import { AutomationEditor } from '@/components/automation/automation-editor';

const card = 'rounded-xl border border-slate-200 bg-white p-5 dark:border-[#22304A] dark:bg-[#111B2E]';
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#334155] dark:hover:bg-slate-800';
const primary = `${button.replace('hover:bg-slate-50', 'hover:bg-indigo-700').replace('dark:hover:bg-slate-800', 'dark:hover:bg-indigo-700')} border-transparent bg-indigo-600 text-white`;
const payload = (rule: AutomationRule): AutomationInput => ({ name: rule.name, trigger: rule.trigger, status: rule.status === 'deleted' ? 'draft' : rule.status, conditions: rule.conditions });
async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message || 'Automation could not be loaded. Please try again.');
  return data as T;
}

export function AutomationSection() {
  const [data, setData] = useState<AutomationOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'rules' | 'templates' | 'history'>('rules');
  const [editor, setEditor] = useState<{ id?: string; revision?: number; input: AutomationInput } | null>(null);

  const refresh = useCallback(async () => {
    try { setData(await request<AutomationOverview>('/api/automations')); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load automation'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  function edit(rule?: AutomationRule, trigger: AutomationTrigger = 'lead.created') {
    setEditor({ id: rule?.id, revision: rule?.revision, input: rule ? payload(rule) : { name: AUTOMATION_TEMPLATES.find(t => t.trigger === trigger)!.name, trigger, status: 'draft', conditions: {} } });
  }
  async function save(input: AutomationInput) {
    setBusy(true);
    try {
      await request(editor?.id ? `/api/automations/${encodeURIComponent(editor.id)}` : '/api/automations', { method: editor?.id ? 'PATCH' : 'POST', body: JSON.stringify(editor?.id ? { ...input, expectedRevision: editor.revision } : input) });
      setEditor(null); setNotice('Automation saved. Active rules run through the server scheduler.'); await refresh();
    } finally { setBusy(false); }
  }
  async function change(rule: AutomationRule, remove = false) {
    if (remove && !window.confirm(`Delete “${rule.name}”? Run history is kept. Default lead alerts resume for creation and assignment rules.`)) return;
    setBusy(true); setError('');
    try {
      await request(`/api/automations/${encodeURIComponent(rule.id)}`, { method: remove ? 'DELETE' : 'PATCH', ...(remove ? {} : { body: JSON.stringify({ ...payload(rule), expectedRevision: rule.revision, status: rule.status === 'active' ? 'paused' : 'active' }) }) });
      setNotice(remove ? 'Automation deleted. History was kept.' : rule.status === 'active' ? 'Automation paused.' : 'Automation enabled.'); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update'); }
    finally { setBusy(false); }
  }
  const canManage = Boolean(data?.canManage && !busy);
  const rules = (data?.rules || []).filter(r => r.name.toLowerCase().includes(search.toLowerCase()));
  return <div className="mx-auto max-w-6xl space-y-5 pb-12 text-slate-900 dark:text-slate-100">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="flex items-center gap-2 text-xl font-bold"><Zap className="size-5 text-indigo-500" />Automation</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Keep lead owners informed and follow-ups on time.</p></div><div className="flex gap-2"><button className={button} onClick={() => void refresh()} disabled={loading || busy}><RefreshCw className="size-4" />Refresh</button><button className={primary} onClick={() => edit()} disabled={!canManage}><Plus className="size-4" />Create automation</button></div></div>
    {error && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">{error}</div>}
    {notice && <div role="status" className="flex items-center justify-between rounded-lg bg-indigo-50 p-3 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">{notice}<button className="ml-3 underline" onClick={() => setNotice('')}>Dismiss</button></div>}
    {loading && <p role="status">Loading automations…</p>}
    {data && <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[['Active rules', data.stats.active], ['Successful runs', data.stats.succeeded], ['Failed runs', data.stats.failed], ['Pending / running', data.stats.pending]].map(([label, value]) => <div key={label} className={card}><div className="text-sm text-slate-500 dark:text-slate-400">{label}</div><div className="mt-2 text-2xl font-bold">{value}</div></div>)}</div>
      <div className="flex gap-3 rounded-lg bg-slate-50 p-4 text-sm dark:bg-[#0B1220]"><Clock className="mt-0.5 size-4 shrink-0" /><div>Active rules need the server scheduler. Notifications appear under the bell and as popups while the CRM is open. Run history confirms processing; enabling a rule does not start the scheduler.<br /><span className="text-slate-500 dark:text-slate-400">One rule per trigger prevents duplicate alerts.</span></div></div>
      {!data.canManage && <p className="text-sm text-slate-500">You can view automations. Ask a workspace administrator to create or change a rule.</p>}
    </>}
    <div className="flex flex-wrap gap-2" aria-label="Automation views">{(['rules', 'templates', 'history'] as const).map(value => <button key={value} aria-pressed={tab === value} className={tab === value ? primary : button} onClick={() => setTab(value)}>{value === 'rules' ? 'My automations' : value === 'templates' ? 'Templates' : 'Run history'}</button>)}</div>
    {tab === 'templates' && <div className="grid gap-4 md:grid-cols-3">{AUTOMATION_TEMPLATES.map(template => {
      const existing = data?.rules.find(r => r.trigger === template.trigger);
      return <div key={template.trigger} className={`${card} flex flex-col gap-3`}><Bell className="size-6 text-indigo-500" /><h2 className="font-semibold">{template.name}</h2><p className="flex-1 text-sm text-slate-500 dark:text-slate-400">{template.description}</p><button className={button} disabled={!canManage} onClick={() => edit(existing, template.trigger)}>{existing ? 'Edit existing rule' : 'Use template'}</button></div>;
    })}</div>}
    {tab === 'rules' && data && <div className={card}>
      <label className="block max-w-sm text-sm">Search automations<input className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-600" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name" /></label>
      {!rules.length && <div className="py-10 text-center"><h2 className="font-semibold">{search ? 'No matching automations' : 'No automations yet'}</h2><p className="mt-2 text-sm text-slate-500">Choose a template to create your first rule. Existing lead alerts continue until you enable or pause a configured rule.</p><button className={`${button} mt-4`} onClick={() => setTab('templates')}>Browse templates</button></div>}
      <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-700">{rules.map(rule => <div key={rule.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
        <div><h2 className="font-semibold">{rule.name} <span className="ml-2 rounded bg-slate-100 px-2 py-1 text-xs font-normal capitalize dark:bg-slate-800">{rule.status}</span></h2><p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{AUTOMATION_TEMPLATES.find(t => t.trigger === rule.trigger)?.name} → Notify lead owner</p><p className="mt-1 text-xs text-slate-500">Status: {rule.conditions.status || 'Any'} · Source: {rule.conditions.source || 'Any'} · Updated {new Date(rule.updatedAt).toLocaleString()}</p></div>
        <div className="flex flex-wrap gap-2"><button className={button} disabled={!canManage} onClick={() => edit(rule)}>Edit / Test</button><button className={button} disabled={!canManage} onClick={() => void change(rule)}>{rule.status === 'active' ? <Pause className="size-4" /> : <Play className="size-4" />}{rule.status === 'active' ? 'Pause' : 'Enable'}</button><button className={`${button} text-red-600`} disabled={!canManage} onClick={() => void change(rule, true)}><Trash2 className="size-4" />Delete</button></div>
      </div>)}</div>
    </div>}
    {tab === 'history' && data && <div className={card}><h2 className="font-semibold">Latest 100 runs</h2><p className="mt-1 text-sm text-slate-500">Sample previews are not saved here. Failed runs retry up to three times.</p>
      {!data.runs.length ? <p className="py-8 text-sm text-slate-500">No runs yet. Enable a rule and allow the server scheduler to process a matching event.</p> : <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b dark:border-slate-700">{['Automation / Lead', 'Status', 'Result', 'Updated'].map(label => <th key={label} className="px-2 py-3 font-medium">{label}</th>)}</tr></thead><tbody>{data.runs.map(run => <tr key={run.id} className="border-b border-slate-100 dark:border-slate-800"><td className="px-2 py-3">{run.ruleName}<div className="text-xs text-slate-500">{run.lead.fullName || 'Unnamed lead'}</div></td><td className="px-2 py-3 capitalize">{run.status}<div className="text-xs text-slate-500">Attempts: {run.attempts}/3</div></td><td className="max-w-sm px-2 py-3">{run.result || 'Waiting for the worker'}</td><td className="whitespace-nowrap px-2 py-3 text-xs">{new Date(run.updatedAt).toLocaleString()}</td></tr>)}</tbody></table></div>}
    </div>}
    {editor && <AutomationEditor initial={editor.input} editing={Boolean(editor.id)} busy={busy} onClose={() => setEditor(null)} onSave={save} />}
  </div>;
}
