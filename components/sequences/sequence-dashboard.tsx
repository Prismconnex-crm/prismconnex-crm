'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Activity, AlertTriangle, Archive, ArchiveRestore, ArrowDown, ArrowUp, CheckCircle2, ChevronLeft, ChevronRight, Copy, Eye,
  GitBranch, ListOrdered, MoreHorizontal, Pause, Pencil, Play, Plus, RefreshCw, Search, Trash2,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { SenderOption } from '@/models/sequence';
import { ConfirmDialog, StatusBadge, button, card, formatDate, input, primary, request } from '@/components/automation/ui';
import { SequenceGettingStarted } from './sequence-getting-started';
import type { OnboardingAction } from '@/lib/sequences/onboarding';

export type SequenceRow = {
  id: string; name: string; status: string; mode: 'graph' | 'linear'; provider: string | null;
  ownerId: string | null; ownerName: string | null; createdAt: string; updatedAt: string;
  steps: number; enrolled: number; inProgress: number; sent: number; replied: number; completed: number;
  pauseReason: string | null;
};
type Scheduler = { status: 'disabled' | 'healthy' | 'delayed' | 'failing' | 'never' | 'unknown'; message: string; lastSuccessAt: string | null; overdue: number };
export type Overview = {
  metrics: {
    total: number; active: number; draft: number; paused: number; completed: number; archived: number;
    enrolled: number; emailed: number; emailsSent: number; uncertainSends: number;
    replies: number; replyRate: number | null; bounces: number; bounceRate: number | null;
    meetings: number; unsubscribes: number; completionRate: number | null;
  };
  sequences: SequenceRow[]; total: number; page: number; pageSize: number;
  scheduler: Scheduler; senders: SenderOption[]; userId: string; role: string; dispatcherEnabled: boolean;
  aiAvailable: boolean; unsubscribeConfigured: boolean;
};

type Props = {
  reloadKey: number;
  onLoaded: (overview: Overview) => void;
  onOpen: (row: SequenceRow) => void;
  onCreate: () => void;
  /** A getting-started or help-center button. */
  onOnboarding: (action: OnboardingAction) => void;
  notify: (text: string, tone?: 'ok' | 'error') => void;
};

const STATUSES = ['all', 'active', 'draft', 'paused', 'completed', 'archived'] as const;
const SORTS = [['updated', 'Last updated'], ['created', 'Created'], ['name', 'Name'], ['enrolled', 'Enrolled'], ['sent', 'Emails sent'], ['replies', 'Replies']] as const;
const PROVIDER: Record<string, string> = { gmail: 'Gmail', outlook: 'Outlook', microsoft365: 'Microsoft 365' };
const SCHEDULER_TONE: Record<Scheduler['status'], string> = {
  healthy: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200',
  delayed: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200',
  failing: 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
  never: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200',
  disabled: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-[#22304A] dark:bg-[#0B1424] dark:text-slate-300',
  unknown: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-[#22304A] dark:bg-[#0B1424] dark:text-slate-300',
};
const rate = (v: number | null) => (v === null ? '—' : `${v}%`);

type Pending = { row: SequenceRow; action: 'delete' | 'archive' | 'pause' } | null;

export function SequenceDashboard({ reloadKey, onLoaded, onOpen, onCreate, onOnboarding, notify }: Props) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all');
  const [sort, setSort] = useState<(typeof SORTS)[number][0]>('updated');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [working, setWorking] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ q, status, sort, dir, page: String(page), pageSize: '10' });
      request<Overview>(`/api/sequences/overview?${params}`, { signal: controller.signal })
        .then((o) => { setData(o); setError(''); onLoaded(o); })
        .catch((e) => { if ((e as Error).name !== 'AbortError') setError(e instanceof Error ? e.message : 'Could not load sequences'); })
        .finally(() => setLoading(false));
    }, q ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [q, status, sort, dir, page, tick, reloadKey, onLoaded]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const canManageRow = (row: SequenceRow) => Boolean(data && ['ADMIN', 'SALES_REP'].includes(data.role) && row.ownerId === data.userId);

  async function run(row: SequenceRow, action: 'pause' | 'resume' | 'duplicate' | 'archive' | 'unarchive' | 'delete') {
    setWorking(row.id); setMenu(null);
    try {
      const base = row.mode === 'graph' ? `/api/sequences/graph/${row.id}` : `/api/sequences/${row.id}`;
      if (action === 'delete') await request(base, { method: 'DELETE' });
      else await request(`${base}/actions`, { method: 'POST', body: JSON.stringify({ action }) });
      notify({
        pause: `“${row.name}” paused. Nothing is sent until you resume.`, resume: `“${row.name}” resumed.`, duplicate: `Copied “${row.name}” as a new draft.`,
        archive: `“${row.name}” archived. Everyone still in it was stopped.`, unarchive: `“${row.name}” restored.`, delete: `“${row.name}” deleted. Queued follow-ups stopped.`,
      }[action]);
      refresh();
    } catch (e) { notify(e instanceof Error ? e.message : 'Action failed', 'error'); }
    finally { setWorking(null); }
  }

  const m = data?.metrics;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const tiles: [string, string | number, string?][] = m ? [
    ['Sequences', m.total, `${m.active} active · ${m.draft} draft · ${m.paused} paused · ${m.completed} completed`],
    ['Enrolled', m.enrolled, `${m.emailed} emailed · ${m.completionRate === null ? 'none finished yet' : `${rate(m.completionRate)} finished`}`],
    ['Emails sent', m.emailsSent, m.uncertainSends ? `Accepted by the provider · ${m.uncertainSends} uncertain` : 'Accepted by the provider'],
    ['Delivery rate', '—', 'Not available: providers confirm acceptance only'],
    ['Reply rate', rate(m.replyRate), `${m.replies} replied · positive replies not classified`],
    ['Bounce rate', rate(m.bounceRate), `${m.bounces} detected in the sending mailbox`],
    ['Meetings booked', m.meetings, 'From connected calendars'],
    ['Unsubscribes', m.unsubscribes, 'Added to the suppression list'],
  ] : [];

  return (
    <div className="space-y-4">
      {data && (
        <div role="status" className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl border px-3 py-1.5 text-[13px] ${SCHEDULER_TONE[data.scheduler.status]}`}>
          {data.scheduler.status === 'healthy' ? <CheckCircle2 className="h-4 w-4" /> : data.scheduler.status === 'failing' ? <AlertTriangle className="h-4 w-4" /> : <Activity className="h-4 w-4" />}
          <span className="font-medium">Scheduler:</span> <span className="min-w-[12rem] flex-1">{data.scheduler.message}</span>
          {data.scheduler.lastSuccessAt && <span className="text-[12px] opacity-80">Last run {formatDate(data.scheduler.lastSuccessAt)}</span>}
        </div>
      )}

      <section aria-label="Sequence metrics" className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8">
        {!m ? Array.from({ length: 8 }, (_, i) => <div key={i} className={`${card} h-[76px] animate-pulse`} />) : tiles.map(([label, value, sub]) => (
          <div key={label} className={`${card} min-w-0 px-3 py-2.5`}>
            <p className="truncate text-[12px] text-slate-500">{label}</p>
            <p className="mt-0.5 text-[20px] font-semibold tabular-nums text-slate-900 dark:text-slate-100">{value}</p>
            {sub && <p className="mt-0.5 truncate text-[11px] text-slate-500" title={sub}>{sub}</p>}
          </div>
        ))}
      </section>

      <SequenceGettingStarted reloadKey={reloadKey + tick} onAction={onOnboarding} />

      <section className={card} aria-label="Sequences">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3 dark:border-[#22304A]">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" aria-hidden />
            <input className={`${input} pl-8`} placeholder="Search sequences" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search sequences" />
          </div>
          <div className="flex flex-wrap gap-1" aria-label="Filter by status">
            {STATUSES.map((s) => (
              <button key={s} type="button" aria-pressed={status === s} onClick={() => { setStatus(s); setPage(1); }}
                className={`rounded-md border px-2 py-1 text-[12px] ${status === s ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200' : 'border-slate-200 text-slate-600 dark:border-[#334155] dark:text-slate-300'}`}>
                {s === 'all' ? 'All' : s[0].toUpperCase() + s.slice(1)}{m && s !== 'all' ? ` ${m[s]}` : ''}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <select className={`${input} !w-auto`} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort by">
              {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <button type="button" className={button} onClick={() => setDir((d) => (d === 'asc' ? 'desc' : 'asc'))} aria-label={dir === 'asc' ? 'Ascending' : 'Descending'}>{dir === 'asc' ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}</button>
            <button type="button" className={button} onClick={refresh} aria-label="Refresh"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
          </div>
        </div>

        {error && <p role="alert" className="m-3 rounded-lg bg-red-50 p-3 text-[13px] text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

        {!data && loading ? (
          <div className="space-y-2 p-3" aria-busy="true">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />)}</div>
        ) : data && data.sequences.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-[14px] font-medium text-slate-800 dark:text-slate-100">{q || status !== 'all' ? 'No sequences match these filters.' : 'No sequences yet'}</p>
            <p className="mt-1 text-[13px] text-slate-500">{q || status !== 'all' ? 'Try another search or status.' : 'Start from a template, an event, AI, or a blank canvas.'}</p>
            {!q && status === 'all' && data.role !== 'VIEWER' && <button type="button" className={`${primary} mt-4`} onClick={onCreate}><Plus className="h-4 w-4" /> New sequence</button>}
          </div>
        ) : data && (
          <div className={`relative overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[860px] text-left text-[13px]">
              <thead className="text-[12px] text-slate-500">
                <tr className="border-b border-slate-100 dark:border-[#22304A]">
                  <th className="px-3 py-2 font-medium">Sequence</th><th className="px-2 font-medium">Status</th><th className="px-2 font-medium">Owner</th>
                  <th className="px-2 text-right font-medium">Steps</th><th className="px-2 text-right font-medium">Enrolled</th><th className="px-2 text-right font-medium">Sent</th>
                  <th className="px-2 text-right font-medium">Replies</th><th className="px-2 font-medium">Updated</th><th className="px-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {data.sequences.map((row) => {
                  const manage = canManageRow(row);
                  const graph = row.mode === 'graph';
                  return (
                    <tr key={row.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60 dark:border-[#22304A] dark:hover:bg-slate-800/30">
                      <td className="max-w-[280px] px-3 py-2">
                        <button type="button" className="block max-w-full truncate text-left font-medium text-slate-900 hover:text-indigo-600 dark:text-slate-100" onClick={() => onOpen(row)}>{row.name}</button>
                        <span className="flex items-center gap-1 text-[11px] text-slate-500">{graph ? <GitBranch className="h-3 w-3" /> : <ListOrdered className="h-3 w-3" />}{graph ? 'Conditional' : 'Simple list'}{row.provider ? ` · ${PROVIDER[row.provider] ?? row.provider}` : ''}</span>
                        {row.pauseReason && <span className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300" title={row.pauseReason}><AlertTriangle className="h-3 w-3" /> Paused automatically</span>}
                      </td>
                      <td className="px-2"><StatusBadge status={row.status} /></td>
                      <td className="max-w-[140px] truncate px-2 text-slate-600 dark:text-slate-300">{row.ownerId === data.userId ? 'You' : row.ownerName ?? '—'}</td>
                      <td className="px-2 text-right tabular-nums">{row.steps}</td>
                      <td className="px-2 text-right tabular-nums">{row.enrolled}{row.inProgress ? <span className="block text-[11px] text-slate-500">{row.inProgress} in progress</span> : null}</td>
                      <td className="px-2 text-right tabular-nums">{row.sent}</td>
                      <td className="px-2 text-right tabular-nums">{row.replied}{row.sent ? <span className="block text-[11px] text-slate-500">{Math.round((row.replied / Math.max(1, row.enrolled)) * 100)}% of enrolled</span> : null}</td>
                      <td className="whitespace-nowrap px-2 text-[12px] text-slate-500">{formatDate(row.updatedAt)}</td>
                      <td className="px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button type="button" className={button} onClick={() => onOpen(row)} aria-label={`${manage && row.status !== 'archived' ? 'Edit' : 'View'} ${row.name}`}>{manage && row.status !== 'archived' ? <Pencil className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                          {manage && (
                            // Portalled popover: the table scrolls horizontally, which would clip an inline dropdown.
                            <Popover open={menu === row.id} onOpenChange={(open) => setMenu(open ? row.id : null)}>
                              <PopoverTrigger asChild>
                                <button type="button" className={button} disabled={working === row.id} aria-haspopup="menu" aria-label={`More actions for ${row.name}`}><MoreHorizontal className="h-4 w-4" /></button>
                              </PopoverTrigger>
                              <PopoverContent align="end" className="w-48 p-1">
                                <div role="menu" aria-label={`Actions for ${row.name}`} className="text-left">
                                  {row.status === 'active' && <MenuItem icon={<Pause className="h-4 w-4" />} label="Pause" onClick={() => { setMenu(null); setPending({ row, action: 'pause' }); }} />}
                                  {row.status === 'paused' && <MenuItem icon={<Play className="h-4 w-4" />} label="Resume" disabled={!data.dispatcherEnabled} onClick={() => void run(row, 'resume')} />}
                                  <MenuItem icon={<Copy className="h-4 w-4" />} label="Duplicate" onClick={() => void run(row, 'duplicate')} />
                                  {graph && row.status !== 'archived' && <MenuItem icon={<Archive className="h-4 w-4" />} label="Archive" onClick={() => { setMenu(null); setPending({ row, action: 'archive' }); }} />}
                                  {graph && row.status === 'archived' && <MenuItem icon={<ArchiveRestore className="h-4 w-4" />} label="Unarchive" onClick={() => void run(row, 'unarchive')} />}
                                  <MenuItem icon={<Trash2 className="h-4 w-4 text-red-500" />} label="Delete" danger onClick={() => { setMenu(null); setPending({ row, action: 'delete' }); }} />
                                </div>
                              </PopoverContent>
                            </Popover>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-[12px] text-slate-500 dark:border-[#22304A]">
            <span>{(page - 1) * data.pageSize + 1}–{Math.min(data.total, page * data.pageSize)} of {data.total}</span>
            <span className="flex gap-1">
              <button type="button" className={button} disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
              <button type="button" className={button} disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
            </span>
          </div>
        )}
      </section>

      <ConfirmDialog open={pending?.action === 'pause'} title={`Pause “${pending?.row.name ?? ''}”?`} confirm="Pause"
        body="Nothing is sent and no tasks are created until you resume. An email already being sent may still finish." onConfirm={() => pending && void run(pending.row, 'pause')} onClose={() => setPending(null)} />
      <ConfirmDialog open={pending?.action === 'archive'} title={`Archive “${pending?.row.name ?? ''}”?`} confirm="Archive"
        body="Everyone still in it is stopped and nothing more is sent. History and versions are kept; you can unarchive it later (it comes back paused)." onConfirm={() => pending && void run(pending.row, 'archive')} onClose={() => setPending(null)} />
      <ConfirmDialog open={pending?.action === 'delete'} title={`Delete “${pending?.row.name ?? ''}”?`} confirm="Delete" destructive
        body="It is removed from Sequence Studio and queued follow-ups stop. An email already being sent may still finish. This cannot be undone here." onConfirm={() => pending && void run(pending.row, 'delete')} onClose={() => setPending(null)} />
    </div>
  );
}

function MenuItem({ icon, label, onClick, danger, disabled }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick}
      className={`flex w-full items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-slate-50 disabled:opacity-50 dark:hover:bg-slate-800 ${danger ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-200'}`}>
      {icon}{label}
    </button>
  );
}
