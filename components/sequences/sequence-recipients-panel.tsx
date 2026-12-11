'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, Loader2, RotateCcw, Search, SkipForward, Square, UserPlus } from 'lucide-react';
import type { RecipientSnapshot } from '@/models/sequence';
import type { SequenceGraph, StepLogDTO } from '@/models/sequence-graph';
import { sequenceLabelOf } from '@/lib/sequences/canvas';
import { StatusBadge, button, card, formatDate, input, primary, request } from '@/components/automation/ui';

export type GraphRecipientRow = {
  id: string; status: string; cursor: string | null; enrollment: number; nextAt: string; startedAt: string; note: string | null;
  data: RecipientSnapshot;
};
type Ref = { kind: 'lead' | 'contact'; id: string };

type Props = {
  sequenceId: string; status: string; canManage: boolean; graph: SequenceGraph; recipients: GraphRecipientRow[];
  draftRecipients: Ref[]; onDraftRecipients: (refs: Ref[]) => void;
  onChanged: () => void; notify: (text: string, tone?: 'ok' | 'error') => void;
};

export function SequenceRecipientsPanel({ sequenceId, status, canManage, graph, recipients, draftRecipients, onDraftRecipients, onChanged, notify }: Props) {
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<RecipientSnapshot[]>([]);
  const [picked, setPicked] = useState<Record<string, RecipientSnapshot>>({});
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, StepLogDTO[]>>({});
  const live = status === 'active' || status === 'paused';

  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<RecipientSnapshot[]>(`/api/sequences/recipients?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then(setCandidates).catch(() => undefined);
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, canManage]);

  const key = (r: { kind: string; sourceId: string }) => `${r.kind}:${r.sourceId}`;
  const draftKeys = new Set(draftRecipients.map((r) => `${r.kind}:${r.id}`));

  async function enroll() {
    const refs = Object.values(picked).map((r) => ({ kind: r.kind, id: r.sourceId }));
    if (!refs.length) return;
    setBusy(true);
    try {
      const result = await request<{ added: number; skipped: { email: string; reason: string }[] }>(`/api/sequences/graph/${sequenceId}/recipients`, { method: 'POST', body: JSON.stringify({ recipients: refs }) });
      notify(`${result.added} enrolled${result.skipped.length ? `; skipped ${result.skipped.map((s) => `${s.email} (${s.reason})`).join(', ')}` : ''}.`);
      setPicked({});
      onChanged();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not enroll', 'error'); }
    finally { setBusy(false); }
  }

  async function act(recipientId: string, action: 'retry' | 'skip' | 'stop') {
    try {
      await request(`/api/sequences/graph/${sequenceId}/recipients`, { method: 'PATCH', body: JSON.stringify({ action, recipientId }) });
      notify(action === 'stop' ? 'Recipient stopped' : action === 'skip' ? 'Step skipped; the recipient continues on the next scheduler tick' : 'Step will be retried on the next scheduler tick');
      setHistory((h) => { const n = { ...h }; delete n[recipientId]; return n; });
      onChanged();
    } catch (e) { notify(e instanceof Error ? e.message : 'Action failed', 'error'); }
  }

  async function toggle(id: string) {
    if (open === id) { setOpen(null); return; }
    setOpen(id);
    if (!history[id]) {
      try { const { logs } = await request<{ logs: StepLogDTO[] }>(`/api/sequences/graph/${sequenceId}/history?recipientId=${encodeURIComponent(id)}`); setHistory((h) => ({ ...h, [id]: logs })); }
      catch (e) { notify(e instanceof Error ? e.message : 'Could not load history', 'error'); }
    }
  }

  const stepName = (cursor: string | null) => {
    const node = graph.nodes.find((n) => n.id === cursor);
    return node ? sequenceLabelOf(node.type) : '—';
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
      {canManage && (
        <div className={`${card} self-start p-3`}>
          <h3 className="mb-1 text-[14px] font-semibold text-slate-800 dark:text-slate-100">{live ? 'Enroll people' : 'Recipients for activation'}</h3>
          <p className="mb-2 text-[12px] text-slate-500">{live ? 'They start at the beginning of the live version.' : 'They are enrolled when you activate. Save the draft to keep this list.'}</p>
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" aria-hidden />
            <input className={`${input} pl-8`} placeholder="Search leads and contacts" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search leads and contacts" />
          </div>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {candidates.map((c) => {
              const k = key(c);
              const checked = live ? Boolean(picked[k]) : draftKeys.has(k);
              return (
                <li key={k}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[13px] hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <input type="checkbox" checked={checked} onChange={() => {
                      if (live) setPicked((p) => { const n = { ...p }; if (n[k]) delete n[k]; else n[k] = c; return n; });
                      else onDraftRecipients(checked ? draftRecipients.filter((r) => `${r.kind}:${r.id}` !== k) : [...draftRecipients, { kind: c.kind, id: c.sourceId }]);
                    }} />
                    <span className="min-w-0"><span className="block truncate text-slate-800 dark:text-slate-100">{c.firstName || c.email}</span><span className="block truncate text-[11px] text-slate-500">{c.email} · {c.kind}{c.companyName ? ` · ${c.companyName}` : ''}</span></span>
                  </label>
                </li>
              );
            })}
            {candidates.length === 0 && <li className="px-2 py-1 text-[12px] text-slate-500">No matching leads or contacts with an email.</li>}
          </ul>
          {live ? (
            <button type="button" className={`${primary} mt-2 w-full`} disabled={busy || !Object.keys(picked).length || status !== 'active'} onClick={enroll}
              title={status !== 'active' ? 'Resume the sequence to enroll people' : undefined}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Enroll {Object.keys(picked).length || ''}
            </button>
          ) : (
            <p className="mt-2 text-[12px] text-slate-500">{draftRecipients.length} selected</p>
          )}
        </div>
      )}

      <div className={card}>
        {recipients.length === 0 ? (
          <p className="p-6 text-center text-[13px] text-slate-500">{live ? 'Nobody is enrolled yet.' : 'People appear here once the sequence is active.'}</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-[#22304A]">
            {recipients.map((r) => (
              <li key={r.id}>
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => toggle(r.id)} aria-expanded={open === r.id}>
                    <ChevronRight className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open === r.id ? 'rotate-90' : ''}`} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-slate-800 dark:text-slate-100">{r.data.firstName || r.data.email} <span className="font-normal text-slate-500">{r.data.email}</span></span>
                      <span className="block truncate text-[12px] text-slate-500">
                        {r.status === 'active' ? `At “${stepName(r.cursor)}” · next ${formatDate(r.nextAt)}` : r.note ?? ''}{r.enrollment > 1 ? ` · enrollment ${r.enrollment}` : ''}
                      </span>
                    </span>
                  </button>
                  <StatusBadge status={r.status} />
                  {canManage && r.status === 'review' && (<>
                    <button type="button" className={button} onClick={() => act(r.id, 'retry')} title="Run the failed step again"><RotateCcw className="h-4 w-4" /> Retry</button>
                    <button type="button" className={button} onClick={() => act(r.id, 'skip')} title="Move past this step"><SkipForward className="h-4 w-4" /> Skip</button>
                  </>)}
                  {canManage && (r.status === 'active' || r.status === 'review') && <button type="button" className={button} onClick={() => act(r.id, 'stop')}><Square className="h-4 w-4" /> Stop</button>}
                </div>
                {r.status === 'review' && r.note && <p className="px-9 pb-2 text-[12px] text-amber-700 dark:text-amber-300">{r.note}</p>}
                {open === r.id && (
                  <ol className="mx-9 mb-3 space-y-1 border-l-2 border-slate-200 pl-3 dark:border-[#22304A]">
                    {!history[r.id] && <li className="text-[12px] text-slate-500">Loading…</li>}
                    {history[r.id]?.length === 0 && <li className="text-[12px] text-slate-500">No steps have run yet.</li>}
                    {history[r.id]?.map((l) => (
                      <li key={l.id} className="text-[12px]">
                        <span className="font-medium text-slate-700 dark:text-slate-200">{sequenceLabelOf(l.nodeType)}</span> <StatusBadge status={l.status} />{' '}
                        <span className="text-slate-600 dark:text-slate-400">{l.message}</span>
                        <span className="text-slate-400"> · {formatDate(l.updatedAt)}{l.attempts > 1 ? ` · ${l.attempts} attempts` : ''}{l.enrollment > 1 ? ` · enrollment ${l.enrollment}` : ''}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
