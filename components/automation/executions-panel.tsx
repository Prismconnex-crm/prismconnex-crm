'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronRight, Loader2, RefreshCw, RotateCcw, X } from 'lucide-react';
import { EXECUTION_STATUSES, type AutomationExecutionDTO, type AutomationRuleSummary, type ExecutionLogDTO, type ExecutionStatus } from '@/models/automation';
import { labelOf } from '@/lib/automation/canvas';
import { ConfirmDialog, StatusBadge, button, card, formatDate, input, request } from './ui';

type Props = {
  rules: AutomationRuleSummary[]; canManage: boolean; initialStatus?: ExecutionStatus | '';
  notify: (message: string, tone?: 'ok' | 'error') => void; onChanged: () => void;
};
type Pending = { kind: 'approve' | 'reject' | 'retry'; execution: AutomationExecutionDTO };

export function ExecutionsPanel({ rules, canManage, initialStatus = '', notify, onChanged }: Props) {
  const [ruleId, setRuleId] = useState('');
  const [status, setStatus] = useState<ExecutionStatus | ''>(initialStatus);
  const [rows, setRows] = useState<AutomationExecutionDTO[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [logs, setLogs] = useState<Record<string, ExecutionLogDTO[]>>({});
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (ruleId) params.set('ruleId', ruleId);
    if (status) params.set('status', status);
    try { setRows(await request<AutomationExecutionDTO[]>(`/api/automations/executions?${params}`)); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load executions'); }
  }, [ruleId, status]);
  useEffect(() => { void load(); }, [load]);

  async function toggle(id: string) {
    if (open === id) { setOpen(null); return; }
    setOpen(id);
    if (!logs[id]) {
      try { const { logs: list } = await request<{ logs: ExecutionLogDTO[] }>(`/api/automations/executions/${id}`); setLogs((l) => ({ ...l, [id]: list })); }
      catch (e) { notify(e instanceof Error ? e.message : 'Could not load the log', 'error'); }
    }
  }

  async function act({ kind, execution }: Pending) {
    try {
      await request(`/api/automations/executions/${execution.id}`, { method: 'POST', body: JSON.stringify({ action: kind, nodeId: kind === 'retry' ? undefined : execution.cursor }) });
      notify(kind === 'approve' ? 'Approved — the step runs on the next scheduler tick' : kind === 'reject' ? 'Rejected — the execution was cancelled' : 'Queued for retry');
      setLogs((l) => { const n = { ...l }; delete n[execution.id]; return n; });
      await load(); onChanged();
    } catch (e) { notify(e instanceof Error ? e.message : 'Action failed', 'error'); }
  }

  return (
    <div className={card}>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 dark:border-[#22304A]">
        <select className={`${input} w-auto`} value={ruleId} onChange={(e) => setRuleId(e.target.value)} aria-label="Filter by automation">
          <option value="">All automations</option>
          {rules.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <select className={`${input} w-auto`} value={status} onChange={(e) => setStatus(e.target.value as ExecutionStatus | '')} aria-label="Filter by status">
          <option value="">All statuses</option>
          {EXECUTION_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
        <button type="button" className={`${button} ml-auto`} onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Refresh</button>
      </div>

      {error && <p className="p-4 text-[13px] text-red-600">{error}</p>}
      {!rows && !error && <div className="flex items-center gap-2 p-6 text-[13px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading executions…</div>}
      {rows?.length === 0 && <p className="p-6 text-center text-[13px] text-slate-500">No executions yet. They appear here when an active automation is triggered.</p>}

      {rows && rows.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-[#22304A]">
          {rows.map((x) => (
            <li key={x.id}>
              <div className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-[13px]">
                <button type="button" onClick={() => toggle(x.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open === x.id}>
                  <ChevronRight className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open === x.id ? 'rotate-90' : ''}`} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-800 dark:text-slate-100">{x.ruleName ?? 'Automation'} <span className="font-normal text-slate-500">· v{x.version}</span></span>
                    <span className="block truncate text-[12px] text-slate-500">{x.payload.lead.fullName || 'Unnamed lead'} · {x.payload.trigger} · {formatDate(x.createdAt)}</span>
                  </span>
                </button>
                <StatusBadge status={x.status} />
                {x.status === 'waiting' && x.resumeAt && <span className="text-[11px] text-slate-500">resumes {formatDate(x.resumeAt)}</span>}
                {x.status === 'failed' && x.retryable && x.resumeAt && <span className="text-[11px] text-slate-500">retry {formatDate(x.resumeAt)}</span>}
                {canManage && x.status === 'awaiting_approval' && (<>
                  <button type="button" className={button} onClick={() => setPending({ kind: 'approve', execution: x })}><Check className="h-4 w-4 text-emerald-600" /> Approve</button>
                  <button type="button" className={button} onClick={() => setPending({ kind: 'reject', execution: x })}><X className="h-4 w-4 text-red-500" /> Reject</button>
                </>)}
                {canManage && x.status === 'failed' && <button type="button" className={button} onClick={() => setPending({ kind: 'retry', execution: x })}><RotateCcw className="h-4 w-4" /> Retry</button>}
              </div>
              {x.error && <p className="px-10 pb-2 text-[12px] text-slate-600 dark:text-slate-400">{x.error}</p>}
              {open === x.id && (
                <ol className="mx-10 mb-3 space-y-1 border-l-2 border-slate-200 pl-3 dark:border-[#22304A]">
                  {!logs[x.id] && <li className="text-[12px] text-slate-500">Loading…</li>}
                  {logs[x.id]?.length === 0 && <li className="text-[12px] text-slate-500">No steps have run yet.</li>}
                  {logs[x.id]?.map((l) => (
                    <li key={l.id} className="text-[12px]">
                      <span className="font-medium text-slate-700 dark:text-slate-200">{labelOf(l.nodeType)}</span> <StatusBadge status={l.status} />{' '}
                      <span className="text-slate-600 dark:text-slate-400">{l.message}</span> <span className="text-slate-400">· {formatDate(l.updatedAt)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={pending?.kind === 'approve' ? 'Approve this step?' : pending?.kind === 'reject' ? 'Reject this step?' : 'Retry this execution?'}
        body={pending?.kind === 'approve' ? 'The step will run on the next scheduler tick (within a minute), using the rule publisher’s connected accounts.'
          : pending?.kind === 'reject' ? 'The execution is cancelled and no further steps run for this lead.'
          : 'Steps that already succeeded are not repeated. A send whose result was uncertain is never retried automatically.'}
        confirm={pending?.kind === 'approve' ? 'Approve' : pending?.kind === 'reject' ? 'Reject' : 'Retry'}
        destructive={pending?.kind === 'reject'}
        onConfirm={() => pending && void act(pending)} onClose={() => setPending(null)}
      />
    </div>
  );
}
