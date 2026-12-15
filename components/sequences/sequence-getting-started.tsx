'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, Circle, LifeBuoy, Loader2, Lock, PartyPopper, RefreshCw, X } from 'lucide-react';
import type { HelpItem, Onboarding, OnboardingAction, OnboardingStep } from '@/lib/sequences/onboarding';
import { button, card, primary, request } from '@/components/automation/ui';

const DISMISSED = 'pcx_sequences_guide_dismissed';
const EXPANDED = 'pcx_sequences_guide_expanded';
type Status = { onboarding: Onboarding; help: HelpItem[] };

/**
 * Getting started (eight tracked steps) and the help center. Progress comes from
 * GET /api/sequences/onboarding, computed on the server from live state
 * (lib/sequences/onboarding.ts), so it survives refreshes and sign-outs. Only
 * the hide/expand preference is kept in this browser.
 */
export function SequenceGettingStarted({ reloadKey, onAction }: { reloadKey: number; onAction: (action: OnboardingAction) => void }) {
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [dismissed, setDismissed] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [help, setHelp] = useState(false);
  const [selecting, setSelecting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await request<Status>('/api/sequences/onboarding')); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load setup progress'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);
  // Read after mount so server and client render the same markup.
  useEffect(() => {
    setDismissed(window.localStorage.getItem(DISMISSED) === '1');
    setExpanded(window.localStorage.getItem(EXPANDED) === '1');
  }, []);

  const toggleExpanded = () => setExpanded((open) => { window.localStorage.setItem(EXPANDED, open ? '0' : '1'); return !open; });
  const dismiss = () => { window.localStorage.setItem(DISMISSED, '1'); setDismissed(true); };
  const reopen = () => { window.localStorage.removeItem(DISMISSED); setDismissed(false); };

  async function track(sequenceId: string) {
    setSelecting(true);
    try { await request('/api/sequences/onboarding', { method: 'POST', body: JSON.stringify({ action: 'select', sequenceId }) }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not change the tracked sequence'); }
    finally { setSelecting(false); }
  }

  if (!data) {
    return (
      <section className={`${card} flex items-center gap-2 p-3 text-[13px] text-slate-500`} aria-label="Getting started">
        {error ? <><AlertTriangle className="h-4 w-4 text-amber-500" /> <span className="flex-1">{error}</span><button type="button" className={button} onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Retry</button></>
          : <><Loader2 className="h-4 w-4 animate-spin" /> Checking your setup…</>}
      </section>
    );
  }

  const o = data.onboarding;
  const issues = data.help.filter((h) => h.active);
  const calm = data.help.filter((h) => !h.active);

  return (
    <div className="space-y-3">
      {!dismissed && (
        <section className={`${card} p-3 sm:p-4`} aria-labelledby="seq-guide-title">
          {o.complete ? (
            <div className="flex items-start gap-3">
              <PartyPopper className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden />
              <div className="min-w-0 flex-1">
                <h2 id="seq-guide-title" className="text-[14px] font-semibold text-emerald-800 dark:text-emerald-300">You&apos;re ready! Sequence Studio setup is complete.</h2>
                <p className="text-[12px] text-slate-500">All 8 steps are done for “{o.tracked?.name}”. Keep an eye on Activity and the help center below.</p>
              </div>
              <button type="button" className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Hide the setup guide" onClick={dismiss}><X className="h-4 w-4" /></button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={expanded} aria-controls="seq-guide-steps" onClick={toggleExpanded}>
                  <h2 id="seq-guide-title" className="text-[14px] font-semibold text-slate-900 dark:text-slate-100">Set up Sequence Studio</h2>
                  <span className="whitespace-nowrap text-[12px] tabular-nums text-slate-500">{o.done} of {o.total} done · {o.percent}%</span>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
                </button>
                {o.candidates.length > 1 && o.tracked && (
                  <label className="flex items-center gap-1.5 text-[12px] text-slate-500">
                    Tracking
                    <select className="max-w-[200px] rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] text-slate-700 dark:border-[#334155] dark:bg-[#0B1424] dark:text-slate-200"
                      value={o.tracked.id} disabled={selecting} onChange={(e) => void track(e.target.value)} aria-label="Sequence tracked by the setup guide">
                      {o.candidates.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.status})</option>)}
                    </select>
                  </label>
                )}
                {o.candidates.length <= 1 && o.tracked && <span className="max-w-[240px] truncate text-[12px] text-slate-500" title={o.tracked.name}>Tracking “{o.tracked.name}”</span>}
                <button type="button" className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Refresh setup progress" onClick={() => void load()}><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                <button type="button" className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Hide the setup guide" onClick={dismiss}><X className="h-4 w-4" /></button>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={o.total} aria-valuenow={o.done} aria-valuetext={`${o.done} of ${o.total} steps done`}>
                <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${o.percent}%` }} />
              </div>
              {o.next && !expanded && <NextStep step={o.next} index={o.steps.indexOf(o.next)} onAction={onAction} />}
              {expanded && (
                <ol id="seq-guide-steps" className="mt-3 divide-y divide-slate-100 dark:divide-[#22304A]">
                  {o.steps.map((step, i) => <StepRow key={step.id} step={step} index={i} isNext={step === o.next} onAction={onAction} />)}
                </ol>
              )}
              {error && <p role="alert" className="mt-2 text-[12px] text-red-600">{error}</p>}
            </>
          )}
        </section>
      )}

      <section className={card} aria-labelledby="seq-help-title">
        <div className="flex items-center gap-2 px-3 py-2.5 sm:px-4">
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={help} aria-controls="seq-help-list" onClick={() => setHelp((h) => !h)}>
            {issues.length ? <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden /> : <LifeBuoy className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />}
            <span id="seq-help-title" className="flex-1 text-[13px] font-medium text-slate-800 dark:text-slate-100">
              Help center{issues.length ? ` · ${issues.length} issue${issues.length === 1 ? '' : 's'} need${issues.length === 1 ? 's' : ''} attention` : ' · no problems detected'}
            </span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${help ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          {dismissed && (
            <button type="button" className="shrink-0 text-[12px] font-medium text-indigo-600 hover:underline dark:text-indigo-300" onClick={reopen}>
              {o.complete ? 'Show setup guide' : `Show setup guide (${o.done}/${o.total})`}
            </button>
          )}
        </div>
        {help && (
          <div id="seq-help-list" className="space-y-2 border-t border-slate-100 px-3 py-3 sm:px-4 dark:border-[#22304A]">
            {issues.map((p) => (
              <div key={p.id} className="rounded-lg bg-amber-50 p-2.5 text-[12px] dark:bg-amber-500/10">
                <div className="flex flex-wrap items-start gap-2">
                  <p className="min-w-0 flex-1 font-medium text-slate-800 dark:text-slate-100"><span className="mr-1 rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-500/30 dark:text-amber-100">Now</span>{p.problem}</p>
                  {p.action && <button type="button" className={`${button} !py-1 text-[12px]`} onClick={() => onAction(p.action!)}>{actionText(p.action)} <ArrowRight className="h-3.5 w-3.5" /></button>}
                </div>
                {p.detail && <p className="mt-1 break-words rounded bg-white/70 px-2 py-1 font-mono text-[11px] text-amber-900 dark:bg-black/20 dark:text-amber-100">{p.detail}</p>}
                <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-400">{p.fix}</p>
              </div>
            ))}
            <details className="text-[12px]">
              <summary className="cursor-pointer select-none py-1 font-medium text-slate-600 dark:text-slate-300">Other common problems ({calm.length})</summary>
              <ul className="mt-1 space-y-2">
                {calm.map((p) => (
                  <li key={p.id}>
                    <p className="font-medium text-slate-700 dark:text-slate-200">{p.problem}</p>
                    <p className="leading-relaxed text-slate-500">{p.fix}</p>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
      </section>
    </div>
  );
}

const actionText = (a: OnboardingAction) => a.kind === 'integrations' ? 'Open integrations' : a.kind === 'create' ? 'New sequence'
  : ({ builder: 'Open builder', recipients: 'Open recipients', settings: 'Open settings', preview: 'Open preview', activate: 'Activate', activity: 'Open activity' } as const)[a.view];

function StatusIcon({ status }: { status: OnboardingStep['status'] }) {
  if (status === 'done') return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />;
  if (status === 'blocked') return <Lock className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />;
  return <Circle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden />;
}
const STATUS_TEXT = { done: 'Done', pending: 'To do', blocked: 'Blocked' } as const;

function NextStep({ step, index, onAction }: { step: OnboardingStep; index: number; onAction: (a: OnboardingAction) => void }) {
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg bg-indigo-50 px-3 py-2 text-[12px] dark:bg-indigo-500/10">
      <span className="font-semibold text-indigo-700 dark:text-indigo-300">Next:</span>
      <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-200"><b>{index + 1}. {step.title}</b>{step.reason ? ` — ${step.reason}` : ''}</span>
      {step.action && <button type="button" className={`${primary} !py-1 text-[12px]`} onClick={() => onAction(step.action!)}>{step.actionLabel} <ArrowRight className="h-3.5 w-3.5" /></button>}
    </div>
  );
}

function StepRow({ step, index, isNext, onAction }: { step: OnboardingStep; index: number; isNext: boolean; onAction: (a: OnboardingAction) => void }) {
  const shown = step.problems.slice(0, 3);
  return (
    <li className={`flex flex-wrap items-start gap-x-3 gap-y-1.5 py-2.5 ${isNext ? '-mx-2 rounded-lg bg-indigo-50/70 px-2 ring-1 ring-indigo-200 dark:bg-indigo-500/10 dark:ring-indigo-500/30' : ''}`} aria-current={isNext ? 'step' : undefined}>
      <span className="mt-0.5"><StatusIcon status={step.status} /></span>
      <div className="min-w-[12rem] flex-1">
        <p className="text-[13px] font-medium text-slate-800 dark:text-slate-100">
          {index + 1}. {step.title}
          <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${step.status === 'done' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' : step.status === 'blocked' ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'}`}>{STATUS_TEXT[step.status]}</span>
        </p>
        <p className="text-[12px] leading-relaxed text-slate-500">{step.status === 'done' ? step.detail : step.reason ?? step.detail}</p>
        {step.status !== 'done' && shown.length > 0 && (
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-slate-600 dark:text-slate-400">
            {shown.map((p, i) => <li key={i}>{p}</li>)}
            {step.problems.length > shown.length && <li>and {step.problems.length - shown.length} more</li>}
          </ul>
        )}
      </div>
      {step.action && (
        <button type="button" className={`${isNext ? primary : button} !py-1 text-[12px]`} onClick={() => onAction(step.action!)}>
          {step.actionLabel}
        </button>
      )}
    </li>
  );
}
