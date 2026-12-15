'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, GitBranch, LayoutTemplate, ListOrdered, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { BLANK_SEQUENCE_GRAPH } from '@/lib/sequences/graph';
import { DEFAULT_EVENT_PLAN, SEQUENCE_TEMPLATES, eventPlanGraph, type EventTouch } from '@/lib/sequences/templates';
import type { SequenceGraph } from '@/models/sequence-graph';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, button, input, primary, request } from '@/components/automation/ui';
import type { SequenceEvent } from './sequence-event-picker';

export type CreateRequest = { graph: SequenceGraph; name: string; event?: SequenceEvent | null };
type Props = {
  open: boolean; onClose: () => void; aiAvailable: boolean;
  onCreate: (request: CreateRequest) => Promise<void>;
  /** The original step-by-step editor (kept for compatibility). */
  onSimpleList: () => void;
};
type View = 'menu' | 'templates' | 'ai' | 'event';
type EventOption = { slug: string; name: string; startDate: string; city: string; country: string; displayDate: string; exact: boolean };

const choice = 'flex w-full items-start gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-indigo-300 hover:bg-indigo-50/50 disabled:opacity-50 dark:border-[#334155] dark:hover:bg-indigo-500/5';
const CHANNELS: Record<EventTouch['channel'], string> = { email: 'Email', call_task: 'Call task', linkedin_task: 'LinkedIn task', meeting_task: 'Meeting task' };
const when = (d: number) => (d === 0 ? 'Event day' : d < 0 ? `${-d} days before` : `${d} days after`);

export function CreateSequenceDialog({ open, onClose, aiAvailable, onCreate, onSimpleList }: Props) {
  const [view, setView] = useState<View>('menu');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // AI
  const [ai, setAi] = useState({ goal: '', audience: '', tone: 'professional' as 'friendly' | 'professional' | 'direct', emails: 3, eventName: '', includeCallTask: true });
  // Event
  const [eventQuery, setEventQuery] = useState('');
  const [events, setEvents] = useState<EventOption[]>([]);
  const [eventsState, setEventsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [event, setEvent] = useState<SequenceEvent | null>(null);
  const [plan, setPlan] = useState<EventTouch[]>(DEFAULT_EVENT_PLAN);
  // An event template (exhibitor outreach, pre/post event) picks its event here, not later in Settings.
  const [pendingTemplate, setPendingTemplate] = useState<(typeof SEQUENCE_TEMPLATES)[number] | null>(null);

  useEffect(() => { if (open) { setView('menu'); setError(''); setBusy(false); setPendingTemplate(null); } }, [open]);
  useEffect(() => {
    if (view !== 'event' || event) return;
    const controller = new AbortController();
    setEventsState('loading');
    const timer = setTimeout(() => {
      request<{ events: EventOption[] }>(`/api/sequences/sources/events?q=${encodeURIComponent(eventQuery)}`, { signal: controller.signal })
        .then((r) => { setEvents(r.events); setEventsState('ready'); })
        .catch(() => { if (!controller.signal.aborted) setEventsState('error'); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [view, eventQuery, event]);

  async function create(req: CreateRequest) {
    setBusy(true); setError('');
    try { await onCreate(req); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not create the sequence'); }
    finally { setBusy(false); }
  }
  async function generate() {
    setBusy(true); setError('');
    try {
      const draft = await request<{ name: string; graph: SequenceGraph }>('/api/sequences/ai-draft', { method: 'POST', body: JSON.stringify(ai) });
      await onCreate({ graph: draft.graph, name: draft.name });
    } catch (e) { setError(e instanceof Error ? e.message : 'The AI draft failed'); }
    finally { setBusy(false); }
  }

  const sortedPlan = [...plan].sort((a, b) => a.offsetDays - b.offsetDays);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto bg-white text-slate-800 dark:bg-[#111B2E] dark:text-slate-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[16px]">
            {view !== 'menu' && <button type="button" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => { setView(pendingTemplate ? 'templates' : 'menu'); setPendingTemplate(null); setError(''); }} aria-label="Back"><ArrowLeft className="h-4 w-4" /></button>}
            {view === 'event' && pendingTemplate ? `${pendingTemplate.name}: choose the event` : { menu: 'New sequence', templates: 'Start from a template', ai: 'Generate with AI', event: 'Event-based sequence' }[view]}
          </DialogTitle>
          <DialogDescription className="text-[13px] text-slate-500">
            {view === 'menu' ? 'Every option creates a draft you can edit before anything is sent.' : view === 'ai' ? 'Claude writes a draft from your brief. You review every email before activating.' : view === 'event' ? 'Touches are timed relative to the event date, in the sequence timezone.' : 'Each template is a complete, editable conditional flow.'}
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-[13px] text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

        {view === 'menu' && (
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" className={choice} disabled={busy} onClick={() => void create({ graph: BLANK_SEQUENCE_GRAPH(), name: 'Untitled sequence' })}>
              <Plus className="mt-0.5 h-5 w-5 text-indigo-500" /><span><b className="block text-[14px]">Start from scratch</b><span className="text-[12px] text-slate-500">A blank canvas with a start step.</span></span>
            </button>
            <button type="button" className={choice} disabled={busy} onClick={() => setView('templates')}>
              <LayoutTemplate className="mt-0.5 h-5 w-5 text-indigo-500" /><span><b className="block text-[14px]">Use a template</b><span className="text-[12px] text-slate-500">Cold outreach, new leads, events, re-engagement…</span></span>
            </button>
            <button type="button" className={choice} disabled={busy || !aiAvailable} onClick={() => setView('ai')} title={aiAvailable ? undefined : 'Set ANTHROPIC_API_KEY on the server to enable AI drafts'}>
              <Sparkles className="mt-0.5 h-5 w-5 text-indigo-500" /><span><b className="block text-[14px]">Generate with AI</b><span className="text-[12px] text-slate-500">{aiAvailable ? 'Describe the goal; get a reviewed draft.' : 'Not configured on this server.'}</span></span>
            </button>
            <button type="button" className={choice} disabled={busy} onClick={() => setView('event')}>
              <CalendarDays className="mt-0.5 h-5 w-5 text-indigo-500" /><span><b className="block text-[14px]">Event-based</b><span className="text-[12px] text-slate-500">Touches 30, 14 and 7 days before, on the day, and after.</span></span>
            </button>
            <button type="button" className={`${choice} sm:col-span-2`} disabled={busy} onClick={onSimpleList}>
              <ListOrdered className="mt-0.5 h-5 w-5 text-slate-400" /><span><b className="block text-[14px]">Simple email list (classic)</b><span className="text-[12px] text-slate-500">The original step-by-step emails without branches. You can convert it to a conditional sequence later.</span></span>
            </button>
          </div>
        )}

        {view === 'templates' && (
          <div className="grid gap-2 sm:grid-cols-2">
            {SEQUENCE_TEMPLATES.map((t) => (
              <button key={t.id} type="button" className={choice} disabled={busy}
                onClick={() => { if (t.needsEvent) { setPendingTemplate(t); setView('event'); } else void create({ graph: t.graph(), name: t.name }); }}>
                <GitBranch className="mt-0.5 h-5 w-5 shrink-0 text-indigo-500" />
                <span><b className="block text-[14px]">{t.name}</b><span className="text-[12px] text-slate-500">{t.description.replace(/\s*Choose the event in Settings\.?/, '')}{t.needsEvent ? ' You choose the event next.' : ''}</span></span>
              </button>
            ))}
          </div>
        )}

        {view === 'ai' && (
          <div className="space-y-3">
            <Field title="Goal" hint="What should these emails achieve? E.g. “Book 20-minute demos with procurement heads at mid-size logistics firms.”">
              <textarea className={`${input} min-h-[80px]`} maxLength={600} value={ai.goal} onChange={(e) => setAi({ ...ai, goal: e.target.value })} />
            </Field>
            <Field title="Audience (optional)"><input className={input} maxLength={300} value={ai.audience} onChange={(e) => setAi({ ...ai, audience: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field title="Tone">
                <select className={input} value={ai.tone} onChange={(e) => setAi({ ...ai, tone: e.target.value as typeof ai.tone })}>
                  <option value="professional">Professional</option><option value="friendly">Friendly</option><option value="direct">Direct</option>
                </select>
              </Field>
              <Field title="Emails"><input type="number" min={1} max={5} className={input} value={ai.emails} onChange={(e) => setAi({ ...ai, emails: Math.min(5, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
              <Field title="Event (optional)"><input className={input} maxLength={200} value={ai.eventName} onChange={(e) => setAi({ ...ai, eventName: e.target.value })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={ai.includeCallTask} onChange={(e) => setAi({ ...ai, includeCallTask: e.target.checked })} /> Add a call task after the first email</label>
            <p className="text-[12px] text-slate-500">Your brief is sent to Anthropic&apos;s API to write the draft. No recipient data is included.</p>
            <div className="flex justify-end">
              <button type="button" className={primary} disabled={busy || ai.goal.trim().length < 5} onClick={() => void generate()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {busy ? 'Writing… (up to a minute)' : 'Generate draft'}
              </button>
            </div>
          </div>
        )}

        {view === 'event' && (
          <div className="space-y-3">
            {!event ? (
              <>
                <input className={input} placeholder="Search upcoming events" value={eventQuery} onChange={(e) => setEventQuery(e.target.value)} aria-label="Search events" />
                <ul className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-[#22304A]">
                  {events.map((ev) => (
                    <li key={ev.slug}><button type="button" className="w-full px-3 py-2 text-left text-[13px] hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => setEvent({ slug: ev.slug, name: ev.name.slice(0, 200), date: ev.startDate })}>
                      <span className="block truncate font-medium">{ev.name}</span><span className="text-[12px] text-slate-500">{ev.displayDate}{ev.exact ? '' : ' (month only, confirm the date)'} · {[ev.city, ev.country].filter(Boolean).join(', ')}</span>
                    </button></li>
                  ))}
                  {eventsState === 'loading' && events.length === 0 && <li className="flex items-center gap-2 px-3 py-2 text-[12px] text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching events…</li>}
                  {eventsState === 'error' && <li role="alert" className="px-3 py-2 text-[12px] text-red-600 dark:text-red-400">Events could not be loaded. Check your connection and type again to retry.</li>}
                  {eventsState === 'ready' && events.length === 0 && <li className="px-3 py-2 text-[12px] text-slate-500">No upcoming events match. You can also pick “Start from scratch” and add event waits later.</li>}
                </ul>
              </>
            ) : (
              <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                <p className="text-[13px]"><b>{event.name}</b> <button type="button" className="ml-1 text-[12px] text-indigo-600 underline" onClick={() => setEvent(null)}>Change</button></p>
                <Field title="Event start date"><input type="date" className={input} value={event.date} onChange={(e) => e.target.value && setEvent({ ...event, date: e.target.value })} /></Field>
              </div>
            )}
            {!pendingTemplate && <div>
              <p className="mb-1 text-[12px] font-medium text-slate-600 dark:text-slate-400">Touches</p>
              <ul className="space-y-1">
                {sortedPlan.map((touch) => {
                  const i = plan.indexOf(touch);
                  return (
                    <li key={i} className="flex items-center gap-2">
                      <input type="number" min={-365} max={365} className={`${input} !w-20`} value={touch.offsetDays} aria-label="Days from the event"
                        onChange={(e) => setPlan(plan.map((t, j) => (j === i ? { ...t, offsetDays: Math.min(365, Math.max(-365, Math.trunc(Number(e.target.value)) || 0)) } : t)))} />
                      <span className="w-28 text-[12px] text-slate-500">{when(touch.offsetDays)}</span>
                      <select className={input} value={touch.channel} aria-label="Channel" onChange={(e) => setPlan(plan.map((t, j) => (j === i ? { offsetDays: t.offsetDays, channel: e.target.value as EventTouch['channel'] } : t)))}>
                        {Object.entries(CHANNELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                      <button type="button" className={button} disabled={plan.length <= 1} onClick={() => setPlan(plan.filter((_, j) => j !== i))} aria-label="Remove touch"><Trash2 className="h-4 w-4" /></button>
                    </li>
                  );
                })}
              </ul>
              <button type="button" className={`${button} mt-2`} disabled={plan.length >= 10} onClick={() => setPlan([...plan, { offsetDays: 5, channel: 'email' }])}><Plus className="h-4 w-4" /> Add touch</button>
              <p className="mt-2 text-[12px] text-slate-500">Each touch waits until that day (at 9:00) and stops if the person has replied. People enrolled after a touch&apos;s day skip it and continue. Email text is pre-written for each stage; edit it in the builder.</p>
            </div>}
            {pendingTemplate && <p className="text-[12px] text-slate-500">{pendingTemplate.description.replace(/\s*Choose the event in Settings\.?/, '')} Its waits count from this date in the sequence timezone, and you can change the date later in Settings.</p>}
            <div className="flex justify-end">
              <button type="button" className={primary} disabled={busy || !event || (!pendingTemplate && new Set(plan.map((t) => t.offsetDays)).size !== plan.length)}
                title={!pendingTemplate && new Set(plan.map((t) => t.offsetDays)).size !== plan.length ? 'Two touches share the same day' : undefined}
                onClick={() => {
                  if (!event) return;
                  if (pendingTemplate) void create({ graph: pendingTemplate.graph(), name: `${pendingTemplate.name}: ${event.name}`.slice(0, 120), event });
                  else void create({ graph: eventPlanGraph(sortedPlan), name: `${event.name.slice(0, 90)} outreach`, event });
                }}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />} {pendingTemplate ? 'Create from template' : 'Create event sequence'}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
