'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, ExternalLink, RefreshCw } from 'lucide-react';
import type { SenderOption, SequenceDraft, SequenceProvider } from '@/models/sequence';

export type SequenceSetupStatus = { senders: SenderOption[]; dispatcherEnabled: boolean };
const names = { gmail: 'Gmail', outlook: 'Outlook Mail', microsoft365: 'Microsoft 365' };
const integrationUrl = '/app/integrations?category=email&from=sequences';
const button = 'inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800';

export function SequenceSetup({ draft, saved, editable, databaseReady, onSelect, onStatus }: {
  draft: SequenceDraft; saved: boolean; editable: boolean; databaseReady: boolean;
  onSelect: (provider: SequenceProvider) => void; onStatus: (status: SequenceSetupStatus) => void;
}) {
  const [status, setStatus] = useState<SequenceSetupStatus | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const active = useRef(true);
  const fetching = useRef(false);
  const refresh = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true; setLoading(true);
    try {
      const response = await fetch('/api/sequences/setup', { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || 'Could not check email connections');
      if (active.current) { setStatus(body); onStatus(body); setError(''); }
    } catch (e) { if (active.current) setError(e instanceof Error ? e.message : 'Could not check email connections'); }
    finally { fetching.current = false; if (active.current) setLoading(false); }
  }, [onStatus]);
  useEffect(() => {
    active.current = true;
    void refresh();
    const focus = () => { void refresh(); };
    window.addEventListener('focus', focus);
    return () => { active.current = false; window.removeEventListener('focus', focus); };
  }, [refresh]);
  const selected = status?.senders.find(s => s.provider === draft.provider);
  const checks = [
    { done: databaseReady, label: 'Sequence storage available', detail: 'Drafts need the Sequence Studio database tables.' },
    { done: Boolean(selected?.ready) && !error, label: 'Selected mailbox connected with read and send access', detail: 'Read access detects incoming replies; send access sends your sequence emails.' },
    { done: draft.recipients.length > 0, label: 'CRM recipients selected', detail: 'Choose leads or contacts with valid email addresses in Recipients.' },
    { done: draft.steps.length > 0 && draft.steps.every(step => step.subject.trim() && step.body.trim()), label: 'Email subjects and messages entered', detail: 'Use Steps to write emails, then Preview to check personalization.' },
    { done: Boolean(draft.timezone) && draft.weekdays.length > 0 && draft.endHour > draft.startHour && draft.dailyLimit > 0, label: 'Sending schedule selected', detail: 'Review the timezone, weekdays, sending hours and daily limit in Settings.' },
    { done: saved, label: 'Current changes saved', detail: 'Save your draft before previewing or launching.' },
    { done: Boolean(status?.dispatcherEnabled) && !error, label: 'Server sending configuration enabled', detail: 'Your administrator must enable scheduled sending. The scheduler must also be running; this check does not verify its heartbeat.' },
  ];
  return <section aria-label="Sequence integration requirements" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#111B2E]">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Email integrations & requirements</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Use the mailbox connected to your account in this workspace. Only one mailbox is required.</p></div><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={loading} onClick={() => void refresh()}><RefreshCw size={15} />{loading ? 'Checking…' : 'Check connections'}</button><a className={button} href={integrationUrl} target="_blank" rel="noopener noreferrer">Email Configuration<ExternalLink size={15} /><span className="sr-only"> (opens in a new tab)</span></a></div></div>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <div className="grid gap-3 md:grid-cols-3">{(['gmail', 'outlook', 'microsoft365'] as const).map(provider => {
      const sender = status?.senders.find(s => s.provider === provider);
      const ready = sender?.ready && !error;
      const label = loading ? 'Checking…' : error ? 'Status unavailable' : ready ? 'Ready for sequences' : !sender?.connected ? 'Connect or reconnect' : !sender.readAccess && !sender.sendAccess ? 'Read and send access needed' : !sender.readAccess ? 'Read access needed' : 'Send access needed';
      return <div key={provider} className={`rounded-lg border p-3 ${draft.provider === provider ? 'border-indigo-400' : 'border-slate-200 dark:border-slate-700'}`}><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{names[provider]}</h3>{draft.provider === provider && <span className="text-xs text-indigo-600 dark:text-indigo-300">Selected</span>}</div><p className="mt-2 break-all text-xs text-slate-500 dark:text-slate-400">{sender?.email || 'Not connected'}</p><p className={`mt-2 text-xs ${ready ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>{label}</p><div className="mt-3 flex flex-wrap gap-2">{ready ? <button type="button" className={button} disabled={!editable || draft.provider === provider || loading} onClick={() => onSelect(provider)}>{draft.provider === provider ? 'Selected sender' : 'Use sender'}</button> : <a className={button} href={integrationUrl} target="_blank" rel="noopener noreferrer">Set up {names[provider]}<ExternalLink size={13} /><span className="sr-only"> (opens in a new tab)</span></a>}</div></div>;
    })}</div>
    <details><summary className="cursor-pointer text-sm font-semibold">Before launching: requirements checklist</summary><ul className="mt-3 grid gap-3 md:grid-cols-2">{checks.map(check => <li key={check.label} className="flex gap-2 text-sm">{check.done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="Complete" /> : <Circle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-label="Needed" />}<div><p>{check.label}</p><p className="text-xs text-slate-500 dark:text-slate-400">{check.detail}</p></div></li>)}</ul><p className="mt-4 text-xs text-slate-500">Open Email Configuration to connect Gmail or grant Microsoft Mail read access followed by Enable sending. Return to this tab and click Check connections. Your unsaved sequence stays here. Saving or selecting a sender does not send any emails; launch requires a separate review.</p></details>
  </section>;
}
