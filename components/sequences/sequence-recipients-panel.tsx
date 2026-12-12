'use client';

import { useCallback, useEffect, useState } from 'react';
import Papa from 'papaparse';
import { ChevronLeft, ChevronRight, Loader2, Pause, Play, RotateCcw, Search, SkipForward, Square, Upload, UserPlus } from 'lucide-react';
import type { RecipientSnapshot } from '@/models/sequence';
import type { SequenceGraph, StepLogDTO } from '@/models/sequence-graph';
import { sequenceLabelOf } from '@/lib/sequences/canvas';
import { StatusBadge, button, card, formatDate, input, primary, request } from '@/components/automation/ui';

export type GraphRecipientRow = {
  id: string; status: string; cursor: string | null; enrollment: number; nextAt: string; startedAt: string; note: string | null;
  data: RecipientSnapshot;
};
type Ref = { kind: 'lead' | 'contact'; id: string };
type Page = { recipients: GraphRecipientRow[]; total: number; counts: Record<string, number>; page: number; pageSize: number };
type ImportResult = { added: number; leadsCreated: number; skipped: { email: string; reason: string }[]; invalid: string[]; queued: number };
type EventOption = { slug: string; name: string; startDate: string; city: string; country: string; displayDate: string };
type ProspectRow = { id: string; fullName: string; email: string; jobTitle: string | null; companyName: string | null; detail: string };
type CsvRow = { email: string; firstName?: string; lastName?: string; fullName?: string; companyName?: string; jobTitle?: string; country?: string };

type Props = {
  sequenceId: string; status: string; canManage: boolean; graph: SequenceGraph;
  draftRecipients: Ref[]; onDraftRecipients: (refs: Ref[]) => void;
  /** Imports write to the saved draft, so they need the current revision and no unsaved edits. */
  revision: number; dirty: boolean;
  onChanged: () => void; notify: (text: string, tone?: 'ok' | 'error') => void;
};

const FILTERS = ['all', 'active', 'paused', 'review', 'completed', 'replied', 'stopped'] as const;
const SOURCES = ['CRM', 'CSV', 'Event', 'Companies'] as const;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const pill = 'rounded-md border px-2 py-0.5 text-[12px]';
const on = 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200';
const off = 'border-slate-200 text-slate-600 dark:border-[#334155] dark:text-slate-300';

/** Maps common CSV headers ("E-mail", "First Name", "Company") onto the import fields. */
function mapCsv(rows: Record<string, string>[]): CsvRow[] {
  const pick = (row: Record<string, string>, ...names: string[]) => {
    for (const [k, v] of Object.entries(row)) if (names.includes(k.toLowerCase().replace(/[^a-z]/g, ''))) return (v ?? '').trim();
    return '';
  };
  return rows.map((row) => ({
    email: pick(row, 'email', 'emailaddress', 'mail'),
    firstName: pick(row, 'firstname', 'first', 'givenname'), lastName: pick(row, 'lastname', 'last', 'surname', 'familyname'),
    fullName: pick(row, 'fullname', 'name', 'contactname'), companyName: pick(row, 'company', 'companyname', 'organization', 'organisation', 'account'),
    jobTitle: pick(row, 'jobtitle', 'title', 'position', 'role'), country: pick(row, 'country', 'location'),
  })).filter((r) => r.email || r.fullName || r.firstName);
}

export function SequenceRecipientsPanel({ sequenceId, status, canManage, graph, draftRecipients, onDraftRecipients, revision, dirty, onChanged, notify }: Props) {
  const live = status === 'active' || status === 'paused';
  const canAdd = canManage && (status === 'draft' || status === 'active');

  // ── Enrolled list (server-paged) ────────────────────────────────────────────
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [q, setQ] = useState('');
  const [pageNo, setPageNo] = useState(1);
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, StepLogDTO[]>>({});
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      request<Page>(`/api/sequences/graph/${sequenceId}/recipients?status=${filter}&q=${encodeURIComponent(q)}&page=${pageNo}&pageSize=25`, { signal: controller.signal })
        .then((p) => { setPage(p); setSelected(new Set()); })
        .catch((e) => { if ((e as Error).name !== 'AbortError') notify(e instanceof Error ? e.message : 'Could not load recipients', 'error'); })
        .finally(() => setLoading(false));
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [sequenceId, filter, q, pageNo, reload, notify]);
  const refresh = useCallback(() => { setReload((n) => n + 1); setHistory({}); onChanged(); }, [onChanged]);

  async function act(recipientId: string, action: 'retry' | 'skip' | 'stop') {
    try {
      await request(`/api/sequences/graph/${sequenceId}/recipients`, { method: 'PATCH', body: JSON.stringify({ action, recipientId }) });
      notify(action === 'stop' ? 'Recipient stopped' : action === 'skip' ? 'Step skipped; the recipient continues on the next scheduler run' : 'The step will be tried again on the next scheduler run');
      refresh();
    } catch (e) { notify(e instanceof Error ? e.message : 'Action failed', 'error'); }
  }
  async function bulk(action: 'pause' | 'resume' | 'stop') {
    try {
      const r = await request<{ changed: number; unchanged: number }>(`/api/sequences/graph/${sequenceId}/recipients`, { method: 'PATCH', body: JSON.stringify({ action, recipientIds: Array.from(selected) }) });
      notify(`${r.changed} recipient(s) ${action === 'pause' ? 'paused' : action === 'resume' ? 'resumed' : 'stopped'}${r.unchanged ? `; ${r.unchanged} could not change from their current status` : ''}.`);
      refresh();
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

  // ── Adding people ──────────────────────────────────────────────────────────
  const [source, setSource] = useState<(typeof SOURCES)[number]>('CRM');
  const [busy, setBusy] = useState(false);
  const [crmQuery, setCrmQuery] = useState('');
  const [candidates, setCandidates] = useState<RecipientSnapshot[]>([]);
  const [picked, setPicked] = useState<Record<string, RecipientSnapshot>>({});
  const [csv, setCsv] = useState<{ name: string; rows: CsvRow[]; invalid: number } | null>(null);
  const [eventQuery, setEventQuery] = useState('');
  const [events, setEvents] = useState<EventOption[]>([]);
  const [event, setEvent] = useState<EventOption | null>(null);
  const [eventFilter, setEventFilter] = useState({ jobTitle: '', country: '', industry: '' });
  const [prospects, setProspects] = useState<ProspectRow[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [companyQuery, setCompanyQuery] = useState('');

  useEffect(() => {
    if (!canAdd || source !== 'CRM') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<RecipientSnapshot[]>(`/api/sequences/recipients?q=${encodeURIComponent(crmQuery)}`, { signal: controller.signal }).then(setCandidates).catch(() => undefined);
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [crmQuery, canAdd, source]);
  useEffect(() => {
    if (!canAdd || source !== 'Event' || event) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<{ events: EventOption[] }>(`/api/sequences/sources/events?q=${encodeURIComponent(eventQuery)}`, { signal: controller.signal }).then((r) => setEvents(r.events)).catch(() => undefined);
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [eventQuery, canAdd, source, event]);
  useEffect(() => { setProspects(null); setChosen(new Set()); }, [source, event]);

  async function loadEventContacts() {
    if (!event) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({ slug: event.slug, ...Object.fromEntries(Object.entries(eventFilter).filter(([, v]) => v.trim())) });
      const { contacts } = await request<{ contacts: { id: string; fullName: string; email: string; jobTitle: string | null; companyName: string | null; country: string | null; standNumber: string | null }[] }>(`/api/sequences/sources/event-contacts?${params}`);
      const rows = contacts.map((c) => ({ id: c.id, fullName: c.fullName, email: c.email, jobTitle: c.jobTitle, companyName: c.companyName, detail: [c.country, c.standNumber && `Stand ${c.standNumber}`].filter(Boolean).join(' · ') }));
      setProspects(rows); setChosen(new Set(rows.slice(0, 500).map((r) => r.id)));
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not load exhibitor contacts', 'error'); }
    finally { setBusy(false); }
  }
  async function loadCompanyContacts() {
    setBusy(true);
    try {
      const { contacts } = await request<{ contacts: { id: string; fullName: string; email: string; jobTitle: string | null; companyName: string; location: string | null }[] }>(`/api/sequences/sources/company-contacts?q=${encodeURIComponent(companyQuery)}`);
      setProspects(contacts.map((c) => ({ id: c.id, fullName: c.fullName, email: c.email, jobTitle: c.jobTitle, companyName: c.companyName, detail: c.location ?? '' })));
      setChosen(new Set());
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not load company contacts', 'error'); }
    finally { setBusy(false); }
  }
  function readCsv(file: File) {
    if (file.size > 2_000_000) { notify('That file is larger than 2 MB. Split it into smaller files of up to 500 rows.', 'error'); return; }
    Papa.parse<Record<string, string>>(file, {
      header: true, skipEmptyLines: true,
      complete: (result) => {
        const rows = mapCsv(result.data);
        if (!rows.length) { notify('No rows with an email column were found. Use a header row such as email, first name, company.', 'error'); return; }
        const invalid = rows.filter((r) => !EMAIL.test(r.email)).length;
        setCsv({ name: file.name, rows: rows.slice(0, 500), invalid });
        if (rows.length > 500) notify(`Only the first 500 of ${rows.length} rows will be imported. Import the rest in another file.`, 'error');
      },
      error: () => notify('Could not read that CSV file.', 'error'),
    });
  }

  function report(r: ImportResult) {
    const parts = [
      live ? `${r.added} enrolled` : `${r.queued} added to the draft`,
      r.leadsCreated ? `${r.leadsCreated} new lead(s) created` : '',
      r.skipped.length ? `${r.skipped.length} skipped (${r.skipped.slice(0, 3).map((s) => `${s.email}: ${s.reason}`).join('; ')}${r.skipped.length > 3 ? '…' : ''})` : '',
      r.invalid.length ? `${r.invalid.length} invalid address(es) ignored` : '',
    ].filter(Boolean);
    notify(`${parts.join(', ')}.`);
  }
  async function importProspects(body: Record<string, unknown>) {
    if (dirty && !live) { notify('Save the draft first; imports are added to the saved draft.', 'error'); return; }
    setBusy(true);
    try {
      const r = await request<ImportResult>(`/api/sequences/graph/${sequenceId}/prospects`, { method: 'POST', body: JSON.stringify({ ...body, ...(live ? {} : { expectedRevision: revision }) }) });
      report(r);
      setCsv(null); setProspects(null); setChosen(new Set());
      refresh();
    } catch (e) { notify(e instanceof Error ? e.message : 'Import failed', 'error'); }
    finally { setBusy(false); }
  }
  async function enrollPicked() {
    const refs = Object.values(picked).map((r) => ({ kind: r.kind, id: r.sourceId }));
    if (!refs.length) return;
    setBusy(true);
    try {
      const result = await request<{ added: number; skipped: { email: string; reason: string }[] }>(`/api/sequences/graph/${sequenceId}/recipients`, { method: 'POST', body: JSON.stringify({ recipients: refs }) });
      notify(`${result.added} enrolled${result.skipped.length ? `; skipped ${result.skipped.map((s) => `${s.email} (${s.reason})`).join(', ')}` : ''}.`);
      setPicked({});
      refresh();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not enroll', 'error'); }
    finally { setBusy(false); }
  }

  const key = (r: { kind: string; sourceId: string }) => `${r.kind}:${r.sourceId}`;
  const draftKeys = new Set(draftRecipients.map((r) => `${r.kind}:${r.id}`));
  const pages = page ? Math.max(1, Math.ceil(page.total / page.pageSize)) : 1;
  const counts = page?.counts ?? {};
  const totalAll = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="grid gap-3 xl:grid-cols-[360px_minmax(0,1fr)]">
      {canAdd && (
        <div className={`${card} self-start p-3`}>
          <h3 className="text-[14px] font-semibold text-slate-800 dark:text-slate-100">{live ? 'Add people' : 'Recipients for activation'}</h3>
          <p className="mb-2 text-[12px] text-slate-500">{live ? 'They start at the beginning of the live version. Suppressed, unsubscribed and duplicate addresses are skipped.' : 'Enrolled when you activate. Suppressed, unsubscribed and duplicate addresses are skipped then.'}</p>
          <div className="mb-3 flex gap-1" role="tablist" aria-label="Source">
            {SOURCES.map((s) => <button key={s} type="button" role="tab" aria-selected={source === s} className={`${pill} ${source === s ? on : off}`} onClick={() => setSource(s)}>{s === 'Companies' ? 'Saved companies' : s}</button>)}
          </div>

          {source === 'CRM' && (
            <>
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" aria-hidden />
                <input className={`${input} pl-8`} placeholder="Search leads and contacts" value={crmQuery} onChange={(e) => setCrmQuery(e.target.value)} aria-label="Search leads and contacts" />
              </div>
              <ul className="max-h-72 space-y-1 overflow-y-auto">
                {candidates.map((c) => {
                  const k = key(c);
                  const checked = live ? Boolean(picked[k]) : draftKeys.has(k);
                  return (
                    <li key={k}>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[13px] hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <input type="checkbox" checked={checked} disabled={!checked && !live && draftRecipients.length >= 500} onChange={() => {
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
                <button type="button" className={`${primary} mt-2 w-full`} disabled={busy || !Object.keys(picked).length} onClick={() => void enrollPicked()}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Enroll {Object.keys(picked).length || ''}
                </button>
              ) : <p className="mt-2 text-[12px] text-slate-500">{draftRecipients.length} selected (max 500). Save the draft to keep this list.</p>}
            </>
          )}

          {source === 'CSV' && (
            <div className="space-y-2">
              <label className={`${button} w-full cursor-pointer`}>
                <Upload className="h-4 w-4" /> Choose a CSV file
                <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) readCsv(f); e.target.value = ''; }} />
              </label>
              <p className="text-[12px] text-slate-500">Header row with an <b>email</b> column; optional first name, last name, company, job title, country. Up to 500 rows. New addresses become leads (source: Import) owned by you.</p>
              {csv && (
                <>
                  <p className="text-[13px]"><b>{csv.name}</b>: {csv.rows.length} row(s){csv.invalid ? <span className="text-red-600"> · {csv.invalid} invalid email(s) will be ignored</span> : ''}</p>
                  <ul className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 text-[12px] dark:border-[#22304A]">
                    {csv.rows.slice(0, 50).map((r, i) => <li key={i} className={`truncate px-2 py-1 ${EMAIL.test(r.email) ? '' : 'text-red-600'}`}>{r.email || '(no email)'} {r.companyName ? `· ${r.companyName}` : ''}</li>)}
                  </ul>
                  <button type="button" className={`${primary} w-full`} disabled={busy || csv.rows.length === csv.invalid} onClick={() => void importProspects({ source: 'csv', rows: csv.rows })}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} {live ? 'Import and enroll' : 'Import into draft'}
                  </button>
                </>
              )}
            </div>
          )}

          {source === 'Event' && (
            <div className="space-y-2">
              {!event ? (
                <>
                  <input className={input} placeholder="Search upcoming events" value={eventQuery} onChange={(e) => setEventQuery(e.target.value)} aria-label="Search events" />
                  <ul className="max-h-60 overflow-y-auto">
                    {events.map((ev) => (
                      <li key={ev.slug}><button type="button" className="w-full rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => setEvent(ev)}>
                        <span className="block truncate font-medium">{ev.name}</span><span className="text-[11px] text-slate-500">{ev.displayDate} · {[ev.city, ev.country].filter(Boolean).join(', ')}</span>
                      </button></li>
                    ))}
                    {events.length === 0 && <li className="px-2 text-[12px] text-slate-500">No upcoming events match.</li>}
                  </ul>
                </>
              ) : (
                <>
                  <p className="text-[13px]"><b>{event.name}</b> <button type="button" className="ml-1 text-[12px] text-indigo-600 underline" onClick={() => setEvent(null)}>Change</button></p>
                  <div className="grid grid-cols-3 gap-1">
                    {(['jobTitle', 'country', 'industry'] as const).map((f) => (
                      <input key={f} className={input} placeholder={f === 'jobTitle' ? 'Job title' : f === 'country' ? 'Country' : 'Industry'} value={eventFilter[f]} onChange={(e) => setEventFilter((x) => ({ ...x, [f]: e.target.value }))} aria-label={`Filter by ${f}`} />
                    ))}
                  </div>
                  <button type="button" className={`${button} w-full`} disabled={busy} onClick={() => void loadEventContacts()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Find exhibitor contacts</button>
                </>
              )}
            </div>
          )}

          {source === 'Companies' && (
            <div className="space-y-2">
              <div className="flex gap-1">
                <input className={input} placeholder="Company name (blank: all saved)" value={companyQuery} onChange={(e) => setCompanyQuery(e.target.value)} aria-label="Filter saved companies" />
                <button type="button" className={button} disabled={busy} onClick={() => void loadCompanyContacts()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Find'}</button>
              </div>
              <p className="text-[12px] text-slate-500">Contacts with an email at companies you saved from Discovery.</p>
            </div>
          )}

          {(source === 'Event' || source === 'Companies') && prospects && (
            <div className="mt-2 space-y-2">
              <div className="flex items-center justify-between text-[12px] text-slate-500">
                <span>{prospects.length} contact(s) · {chosen.size} selected</span>
                <span className="space-x-2">
                  <button type="button" className="underline" onClick={() => setChosen(new Set(prospects.slice(0, 500).map((p) => p.id)))}>All</button>
                  <button type="button" className="underline" onClick={() => setChosen(new Set())}>None</button>
                </span>
              </div>
              <ul className="max-h-60 space-y-0.5 overflow-y-auto">
                {prospects.map((p) => (
                  <li key={p.id}><label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[12px] hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <input type="checkbox" checked={chosen.has(p.id)} disabled={!chosen.has(p.id) && chosen.size >= 500} onChange={() => setChosen((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} />
                    <span className="min-w-0"><span className="block truncate text-slate-800 dark:text-slate-100">{p.fullName || p.email}{p.jobTitle ? ` · ${p.jobTitle}` : ''}</span><span className="block truncate text-slate-500">{p.email}{p.companyName ? ` · ${p.companyName}` : ''}{p.detail ? ` · ${p.detail}` : ''}</span></span>
                  </label></li>
                ))}
                {prospects.length === 0 && <li className="px-2 text-[12px] text-slate-500">No contacts with a usable email.</li>}
              </ul>
              <button type="button" className={`${primary} w-full`} disabled={busy || !chosen.size}
                onClick={() => void importProspects(source === 'Event' ? { source: 'event', eventSlug: event!.slug, contactIds: Array.from(chosen) } : { source: 'company', contactIds: Array.from(chosen) })}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} {live ? `Enroll ${chosen.size}` : `Add ${chosen.size} to draft`}
              </button>
              <p className="text-[11px] text-slate-500">Each contact becomes (or matches) a lead so replies, tasks and automations work as usual.</p>
            </div>
          )}
        </div>
      )}

      <div className={`${card} min-w-0`}>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3 dark:border-[#22304A]">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" aria-hidden />
            <input className={`${input} pl-8`} placeholder="Search name, email or company" value={q} onChange={(e) => { setQ(e.target.value); setPageNo(1); }} aria-label="Search recipients" />
          </div>
          <div className="flex flex-wrap gap-1" aria-label="Filter by status">
            {FILTERS.map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} className={`${pill} ${filter === f ? on : off}`} onClick={() => { setFilter(f); setPageNo(1); }}>
                {f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)} {f === 'all' ? totalAll : f === 'active' ? (counts.active ?? 0) + (counts.processing ?? 0) : counts[f] ?? 0}
              </button>
            ))}
          </div>
        </div>
        {canManage && selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-indigo-50/50 px-3 py-2 text-[13px] dark:border-[#22304A] dark:bg-indigo-500/5">
            <span className="font-medium">{selected.size} selected</span>
            <button type="button" className={button} onClick={() => void bulk('pause')}><Pause className="h-4 w-4" /> Pause</button>
            <button type="button" className={button} onClick={() => void bulk('resume')}><Play className="h-4 w-4" /> Resume</button>
            <button type="button" className={button} onClick={() => void bulk('stop')}><Square className="h-4 w-4" /> Stop</button>
            <button type="button" className="ml-auto text-[12px] underline" onClick={() => setSelected(new Set())}>Clear</button>
          </div>
        )}
        {!page && loading ? (
          <div className="space-y-2 p-3" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />)}</div>
        ) : !page || page.recipients.length === 0 ? (
          <p className="p-6 text-center text-[13px] text-slate-500">{q || filter !== 'all' ? 'Nobody matches these filters.' : live ? 'Nobody is enrolled yet.' : 'People appear here once the sequence is active.'}</p>
        ) : (
          <ul className={`divide-y divide-slate-100 dark:divide-[#22304A] ${loading ? 'opacity-60' : ''}`}>
            {page.recipients.map((r) => (
              <li key={r.id}>
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                  {canManage && <input type="checkbox" aria-label={`Select ${r.data.email}`} checked={selected.has(r.id)} onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} />}
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => void toggle(r.id)} aria-expanded={open === r.id}>
                    <ChevronRight className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open === r.id ? 'rotate-90' : ''}`} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-slate-800 dark:text-slate-100">{r.data.firstName || r.data.email} <span className="font-normal text-slate-500">{r.data.email}{r.data.companyName ? ` · ${r.data.companyName}` : ''}</span></span>
                      <span className="block truncate text-[12px] text-slate-500">
                        {r.status === 'active' || r.status === 'paused' ? `At “${stepName(r.cursor)}”${r.status === 'active' ? ` · next ${formatDate(r.nextAt)}` : ''}` : r.note ?? ''}{r.enrollment > 1 ? ` · enrollment ${r.enrollment}` : ''}
                      </span>
                    </span>
                  </button>
                  <StatusBadge status={r.status} />
                  {canManage && r.status === 'review' && (<>
                    <button type="button" className={button} onClick={() => void act(r.id, 'retry')} title="Run the failed step again. For an uncertain email, check the Sent folder first."><RotateCcw className="h-4 w-4" /> Retry</button>
                    <button type="button" className={button} onClick={() => void act(r.id, 'skip')} title="Move past this step"><SkipForward className="h-4 w-4" /> Skip</button>
                  </>)}
                  {canManage && ['active', 'review', 'paused'].includes(r.status) && <button type="button" className={button} onClick={() => void act(r.id, 'stop')}><Square className="h-4 w-4" /> Stop</button>}
                </div>
                {r.status === 'review' && r.note && <p className="px-9 pb-2 text-[12px] text-amber-700 dark:text-amber-300">{r.note}</p>}
                {open === r.id && (
                  <ol className="mx-9 mb-3 space-y-1 border-l-2 border-slate-200 pl-3 dark:border-[#22304A]" aria-label="Activity timeline">
                    <li className="text-[12px] text-slate-500">Enrolled {formatDate(r.startedAt)}</li>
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
        {page && page.total > page.pageSize && (
          <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-[12px] text-slate-500 dark:border-[#22304A]">
            <span>{(pageNo - 1) * page.pageSize + 1}–{Math.min(page.total, pageNo * page.pageSize)} of {page.total}</span>
            <span className="flex gap-1">
              <button type="button" className={button} disabled={pageNo <= 1} onClick={() => setPageNo((p) => p - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
              <button type="button" className={button} disabled={pageNo >= pages} onClick={() => setPageNo((p) => p + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
