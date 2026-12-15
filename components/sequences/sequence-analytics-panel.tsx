'use client';

import { useEffect, useState } from 'react';
import { Info, Loader2 } from 'lucide-react';
import type { SequenceGraph } from '@/models/sequence-graph';
import { sequenceLabelOf } from '@/lib/sequences/canvas';
import { card, input, request } from '@/components/automation/ui';

type Analytics = {
  from: string; to: string;
  funnel: { enrolled: number; emailed: number; replied: number; meetings: number; bounced: number; unsubscribed: number; completed: number; stopped: number; review: number; active: number };
  steps: { nodeId: string; nodeType: string; status: string; count: number }[];
  variants: { nodeId: string; variant: string; sent: number; replied: number }[];
  lastStepBeforeReply: { nodeId: string; replies: number }[];
  daily: { day: string; sent: number; replies: number }[];
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : '—');

/** One measure per chart (never two y-scales): sent and replies are drawn as two small multiples. */
function DailyBars({ title, values, days }: { title: string; values: number[]; days: string[] }) {
  const max = Math.max(1, ...values);
  const w = 600, h = 90, gap = 2;
  const bw = Math.max(1, w / values.length - gap);
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 flex justify-between text-[12px] text-slate-600 dark:text-slate-300"><span className="font-medium">{title} per day</span><span>{total} total · peak {Math.max(0, ...values)}</span></figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-[90px] w-full" role="img" aria-label={`${title} per day, ${total} in total`} preserveAspectRatio="none">
        <line x1={0} x2={w} y1={h - 0.5} y2={h - 0.5} className="stroke-slate-300 dark:stroke-slate-600" strokeWidth={1} />
        {values.map((v, i) => {
          const bh = v ? Math.max(2, (v / max) * (h - 4)) : 0;
          return (
            <g key={days[i]}>
              {/* Hit target is the full column, larger than the bar. */}
              <rect x={i * (bw + gap)} y={0} width={bw + gap} height={h} fill="transparent"><title>{`${days[i]}: ${v} ${title.toLowerCase()}`}</title></rect>
              {v > 0 && <rect x={i * (bw + gap)} y={h - bh} width={bw} height={bh} rx={Math.min(2, bw / 2)} className="fill-indigo-500 dark:fill-indigo-400 pointer-events-none" />}
            </g>
          );
        })}
      </svg>
      <div className="mt-0.5 flex justify-between text-[11px] text-slate-500"><span>{days[0]}</span><span>{days.at(-1)}</span></div>
    </figure>
  );
}

export function SequenceAnalyticsPanel({ sequenceId, graph }: { sequenceId: string; graph: SequenceGraph }) {
  const [to, setTo] = useState(() => iso(new Date()));
  const [from, setFrom] = useState(() => iso(new Date(Date.now() - 29 * 86_400_000)));
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!from || !to || from > to) return;
    const controller = new AbortController();
    setLoading(true); setError('');
    request<Analytics>(`/api/sequences/graph/${sequenceId}/analytics?from=${from}&to=${to}`, { signal: controller.signal })
      .then(setData)
      .catch((e) => { if ((e as Error).name !== 'AbortError') setError(e instanceof Error ? e.message : 'Could not load analytics'); })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [sequenceId, from, to]);

  const order = new Map(graph.nodes.map((n, i) => [n.id, i]));
  const emails = graph.nodes.filter((n) => n.type === 'send_email');
  const emailName = (id: string) => {
    const i = emails.findIndex((n) => n.id === id);
    return i >= 0 ? `Email ${i + 1}` : 'Removed step';
  };

  const f = data?.funnel;
  const stages = f ? [['Enrolled', f.enrolled], ['Emailed', f.emailed], ['Replied', f.replied], ['Meeting booked', f.meetings]] as const : [];
  const stepRows = data ? Array.from(data.steps.reduce((m, s) => {
    const row = m.get(s.nodeId) ?? { nodeId: s.nodeId, nodeType: s.nodeType, counts: {} as Record<string, number> };
    row.counts[s.status] = (row.counts[s.status] ?? 0) + s.count;
    return m.set(s.nodeId, row);
  }, new Map<string, { nodeId: string; nodeType: string; counts: Record<string, number> }>()).values())
    .filter((r) => r.nodeType !== 'condition' && r.nodeType !== 'sequence.start')
    .sort((a, b) => (order.get(a.nodeId) ?? 999) - (order.get(b.nodeId) ?? 999)) : [];
  const credited = new Map(data?.lastStepBeforeReply.map((r) => [r.nodeId, r.replies]) ?? []);

  return (
    <div className="space-y-3">
      <div className={`${card} flex flex-wrap items-end gap-3 p-3`}>
        <label className="text-[12px] text-slate-600 dark:text-slate-400">From<input type="date" className={`${input} mt-1`} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-[12px] text-slate-600 dark:text-slate-400">To<input type="date" className={`${input} mt-1`} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="flex gap-1">
          {[7, 30, 90].map((d) => (
            <button key={d} type="button" className="rounded-md border border-slate-200 px-2 py-1 text-[12px] text-slate-600 hover:bg-slate-50 dark:border-[#334155] dark:text-slate-300 dark:hover:bg-slate-800"
              onClick={() => { setTo(iso(new Date())); setFrom(iso(new Date(Date.now() - (d - 1) * 86_400_000))); }}>Last {d} days</button>
          ))}
        </div>
        {loading && <Loader2 className="mb-2 h-4 w-4 animate-spin text-slate-400" aria-label="Loading" />}
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-[13px] text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {f && (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            <section className={`${card} p-4`} aria-labelledby="funnel-title">
              <h3 id="funnel-title" className="mb-3 text-[14px] font-semibold">Funnel <span className="font-normal text-slate-500">· people who started in this range</span></h3>
              {f.enrolled === 0 ? <p className="text-[13px] text-slate-500">Nobody started in this date range.</p> : (
                <ul className="space-y-2.5">
                  {stages.map(([label, value]) => (
                    <li key={label}>
                      <div className="mb-1 flex justify-between text-[12px]"><span className="text-slate-700 dark:text-slate-200">{label}</span><span className="tabular-nums text-slate-600 dark:text-slate-300">{value} · {pct(value, f.enrolled)}</span></div>
                      <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-2.5 rounded-full bg-indigo-500 dark:bg-indigo-400" style={{ width: `${(value / f.enrolled) * 100}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className={`${card} p-4`} aria-labelledby="outcomes-title">
              <h3 id="outcomes-title" className="mb-3 text-[14px] font-semibold">Outcomes</h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
                {([
                  ['Reply rate', pct(f.replied, f.emailed)], ['Completed', f.completed], ['In progress', f.active],
                  ['Bounced', f.bounced], ['Unsubscribed', f.unsubscribed], ['Stopped', f.stopped], ['Needs review', f.review],
                ] as const).map(([k, v]) => <div key={k}><dt className="text-[12px] text-slate-500">{k}</dt><dd className="text-[18px] font-semibold tabular-nums">{v}</dd></div>)}
              </dl>
              <p className="mt-3 flex gap-1.5 text-[12px] text-slate-500"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Delivery rate is not shown: mail providers only confirm they accepted a message. Bounces are counted only when a non-delivery report reaches the sending mailbox (Gmail or Outlook). Positive-reply sentiment and link clicks are not tracked.</p>
            </section>
          </div>

          <section className={`${card} grid gap-4 p-4 md:grid-cols-2`} aria-label="Daily activity">
            <DailyBars title="Emails sent" values={data!.daily.map((d) => d.sent)} days={data!.daily.map((d) => d.day)} />
            <DailyBars title="Replies" values={data!.daily.map((d) => d.replies)} days={data!.daily.map((d) => d.day)} />
          </section>

          <section className={`${card} relative overflow-x-auto p-4`} aria-labelledby="steps-title">
            <h3 id="steps-title" className="mb-2 text-[14px] font-semibold">Step performance</h3>
            {stepRows.length === 0 ? <p className="text-[13px] text-slate-500">No steps ran in this range.</p> : (
              <table className="w-full text-left text-[13px]">
                <thead className="text-[12px] text-slate-500"><tr><th className="py-1.5 pr-3 font-medium">Step</th><th className="pr-3 font-medium">Done</th><th className="pr-3 font-medium">Skipped</th><th className="pr-3 font-medium">Failed</th><th className="pr-3 font-medium">Uncertain</th><th className="font-medium">Replies after</th></tr></thead>
                <tbody>
                  {stepRows.map((r) => (
                    <tr key={r.nodeId} className="border-t border-slate-100 dark:border-[#22304A]">
                      <td className="py-1.5 pr-3">{r.nodeType === 'send_email' ? emailName(r.nodeId) : sequenceLabelOf(r.nodeType)}</td>
                      <td className="pr-3 tabular-nums">{r.counts.succeeded ?? 0}</td>
                      <td className="pr-3 tabular-nums">{r.counts.skipped ?? 0}</td>
                      <td className="pr-3 tabular-nums">{r.counts.failed ?? 0}</td>
                      <td className="pr-3 tabular-nums">{r.counts.uncertain ?? 0}</td>
                      <td className="tabular-nums">{r.nodeType === 'send_email' ? credited.get(r.nodeId) ?? 0 : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="mt-2 text-[12px] text-slate-500">&quot;Replies after&quot; credits each reply to the last email the person received. &quot;Done&quot; for an email means the provider accepted it.</p>
          </section>

          {data!.variants.some((v) => v.variant === 'B') && (
            <section className={`${card} relative overflow-x-auto p-4`} aria-labelledby="ab-title">
              <h3 id="ab-title" className="mb-2 text-[14px] font-semibold">A/B tests</h3>
              <table className="w-full text-left text-[13px]">
                <thead className="text-[12px] text-slate-500"><tr><th className="py-1.5 pr-3 font-medium">Step</th><th className="pr-3 font-medium">Variant</th><th className="pr-3 font-medium">Sent</th><th className="pr-3 font-medium">Replied</th><th className="font-medium">Reply rate</th></tr></thead>
                <tbody>
                  {data!.variants.filter((v) => data!.variants.some((x) => x.nodeId === v.nodeId && x.variant === 'B'))
                    .sort((a, b) => (order.get(a.nodeId) ?? 0) - (order.get(b.nodeId) ?? 0) || a.variant.localeCompare(b.variant))
                    .map((v) => (
                      <tr key={`${v.nodeId}:${v.variant}`} className="border-t border-slate-100 dark:border-[#22304A]">
                        <td className="py-1.5 pr-3">{emailName(v.nodeId)}</td><td className="pr-3">{v.variant}</td>
                        <td className="pr-3 tabular-nums">{v.sent}</td><td className="pr-3 tabular-nums">{v.replied}</td><td className="tabular-nums">{pct(v.replied, v.sent)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <p className="mt-2 text-[12px] text-slate-500">Small samples are noisy: wait for at least a few dozen sends per variant before choosing a winner.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
