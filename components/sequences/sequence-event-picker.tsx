'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { Field, input, request } from '@/components/automation/ui';

export type SequenceEvent = { slug: string; name: string; date: string };
type EventOption = { slug: string; name: string; startDate: string; city: string; country: string; displayDate: string; exact: boolean };

/**
 * Picks a Find Shows event for event-relative waits. The start date is editable:
 * catalog dates can be month-only ("exact" false), and events move.
 */
export function SequenceEventPicker({ value, disabled, onChange }: { value: SequenceEvent | null; disabled: boolean; onChange: (event: SequenceEvent | null) => void }) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<EventOption[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [inexact, setInexact] = useState(false);

  useEffect(() => {
    if (value || disabled) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState('loading');
      request<{ events: EventOption[] }>(`/api/sequences/sources/events?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((r) => { setOptions(r.events); setState('ready'); })
        .catch(() => { if (!controller.signal.aborted) setState('error'); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, value, disabled]);

  if (value) {
    return (
      <div className="space-y-2 rounded-lg border border-slate-200 p-2 dark:border-[#334155]">
        <div className="flex items-start gap-2 text-[13px]">
          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" />
          <span className="min-w-0 flex-1 font-medium">{value.name}</span>
          {!disabled && <button type="button" className="rounded p-0.5 text-slate-400 hover:text-slate-700" onClick={() => onChange(null)} aria-label="Remove event"><X className="h-4 w-4" /></button>}
        </div>
        <Field title="Event start date" hint={inexact ? 'The catalog only lists the month. Confirm the exact first day.' : 'Event-relative waits count from this day. Change it if the event moves.'}>
          <input type="date" className={input} disabled={disabled} value={value.date} onChange={(e) => e.target.value && onChange({ ...value, date: e.target.value })} />
        </Field>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <input className={input} disabled={disabled} placeholder="Search upcoming events (optional)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search events" />
      {!disabled && (
        <ul className="max-h-44 overflow-y-auto">
          {options.map((ev) => (
            <li key={ev.slug}>
              <button type="button" className="w-full rounded-lg px-2 py-1 text-left text-[12px] hover:bg-slate-50 dark:hover:bg-slate-800/50"
                onClick={() => { setInexact(!ev.exact); onChange({ slug: ev.slug, name: ev.name.slice(0, 200), date: ev.startDate }); }}>
                <span className="block truncate font-medium text-slate-800 dark:text-slate-100">{ev.name}</span>
                <span className="text-slate-500">{ev.displayDate}{ev.exact ? '' : ' (month only)'} · {[ev.city, ev.country].filter(Boolean).join(', ')}</span>
              </button>
            </li>
          ))}
          {state === 'loading' && options.length === 0 && <li className="px-2 text-[12px] text-slate-500">Searching events…</li>}
          {state === 'error' && <li role="alert" className="px-2 text-[12px] text-red-600 dark:text-red-400">Events could not be loaded. Type again to retry.</li>}
          {state === 'ready' && options.length === 0 && <li className="px-2 text-[12px] text-slate-500">No upcoming events match.</li>}
        </ul>
      )}
      <p className="text-[11px] text-slate-500">Needed only for waits like “7 days before the event”. Fills {'{{EventName}}'} and {'{{EventDate}}'}.</p>
    </div>
  );
}
