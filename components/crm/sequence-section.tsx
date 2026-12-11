'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { Copy, GitBranch, ListOrdered, Mail, Pause, Play, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { BLANK_SEQUENCE_GRAPH, SEQUENCE_TEMPLATE_GRAPH, linearToGraph } from '@/lib/sequences/graph';
import type { SequenceGraph } from '@/models/sequence-graph';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { SequenceSetup, type SequenceSetupStatus } from '@/components/sequences/sequence-setup';
import type {
  RecipientSnapshot,
  SenderOption,
  SequenceDetail,
  SequenceDraft,
  SequenceRecord,
} from '@/models/sequence';

type Index = {
  sequences: SequenceRecord[];
  senders: SenderOption[];
  userId: string;
  role: string;
  dispatcherEnabled: boolean;
};
// React Flow needs the browser; load the conditional builder on the client only.
const SequenceGraphEditor = dynamic(() => import('@/components/sequences/sequence-graph-editor').then((m) => m.SequenceGraphEditor), {
  ssr: false,
  loading: () => <p className="p-6 text-sm text-slate-500">Loading the sequence builder…</p>,
});
const isGraph = (sequence: SequenceRecord) => (sequence.config as { mode?: string } | null)?.mode === 'graph';
type Preview = { recipient: RecipientSnapshot; steps: { subject: string; body: string }[] }[];
const tabs = ['Overview', 'Steps', 'Recipients', 'Activity', 'Settings'] as const;
const names = { gmail: 'Gmail', outlook: 'Outlook Mail', microsoft365: 'Microsoft 365' };
const panel =
  'rounded-2xl border border-slate-200 bg-white p-5 dark:border-[#22304A] dark:bg-[#111B2E]';
const input =
  'w-full rounded-lg border border-slate-200 bg-transparent px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-[#334155] disabled:opacity-60';
const button =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#334155] dark:hover:bg-slate-800';
const primary = `${button} border-transparent bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-700`;
function blank(): SequenceDraft {
  return {
    name: 'Untitled sequence',
    provider: 'gmail',
    eventName: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    startHour: 9,
    endHour: 17,
    weekdays: [1, 2, 3, 4, 5],
    dailyLimit: 20,
    steps: [
      {
        waitDays: 0,
        subject: 'Hello {{firstName}}',
        body: 'Hi {{firstName}},\n\nI wanted to get in touch and learn more about your priorities. Would you be available for a short conversation?',
      },
    ],
    recipients: [],
  };
}
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  // Gateways can answer with an HTML error page; never surface a JSON parse error.
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null)
    throw new Error(
      data?.error?.message ||
        `Could not complete this action (HTTP ${response.status}). Refresh to check whether it took effect.`
    );
  return data;
}
const displayDate = (value: string) => new Date(value).toLocaleString();

export function SequenceSection() {
  const [index, setIndex] = useState<Index | null>(null),
    [detail, setDetail] = useState<SequenceDetail | null>(null);
  const [draft, setDraft] = useState<SequenceDraft>(blank),
    [tab, setTab] = useState<(typeof tabs)[number]>('Overview');
  const [candidates, setCandidates] = useState<RecipientSnapshot[]>([]),
    [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [dirty, setDirty] = useState(false);
  const [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null),
    [previewIndex, setPreviewIndex] = useState(0),
    [reviewLaunch, setReviewLaunch] = useState(false);
  const [graphId, setGraphId] = useState<string | null>(null),
    [chooser, setChooser] = useState(false);
  const canManage = index?.role === 'ADMIN' || index?.role === 'SALES_REP';
  const own = !detail || detail.sequence.config.ownerId === index?.userId;
  const editable = Boolean(canManage && own && (!detail || detail.sequence.status === 'draft'));
  const refreshIndex = useCallback(async () => {
    const data = await api<Index>('/api/sequences');
    setIndex(data);
    return data;
  }, []);
  const syncSetup = useCallback((status: SequenceSetupStatus) => {
    setIndex(current => current ? { ...current, senders: status.senders, dispatcherEnabled: status.dispatcherEnabled } : current);
  }, []);
  const load = useCallback(async (id: string) => {
    const data = await api<SequenceDetail>(`/api/sequences/${id}`);
    setDetail(data);
    setDraft(data.sequence.config);
    setDirty(false);
  }, []);
  useEffect(() => {
    let alive = true;
    api<Index>('/api/sequences')
      .then((data) => {
        if (alive) setIndex(data);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<RecipientSnapshot[]>(`/api/sequences/recipients?q=${encodeURIComponent(search)}`, {
        signal: controller.signal,
      })
        .then(setCandidates)
        .catch((e) => {
          if (e.name !== 'AbortError') setError(e.message);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search]);
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
  function change(patch: Partial<SequenceDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setDirty(true);
    setNotice('');
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }
  function discardOkay() {
    return !dirty || window.confirm('Discard your unsaved sequence changes?');
  }
  async function save() {
    const saved = await api<SequenceRecord>(
      detail ? `/api/sequences/${detail.sequence.id}` : '/api/sequences',
      { method: detail ? 'PATCH' : 'POST', body: JSON.stringify(draft) }
    );
    await load(saved.id);
    await refreshIndex();
    setNotice('Draft saved.');
  }
  async function action(name: string, recipientId?: string, previewIndex?: number) {
    if (!detail) return;
    const response = await api<{ result: SequenceRecord | null }>(
      `/api/sequences/${detail.sequence.id}/actions`,
      { method: 'POST', body: JSON.stringify({ action: name, recipientId, previewIndex }) }
    );
    if (name === 'duplicate' && response.result) await load(response.result.id);
    else await load(detail.sequence.id);
    await refreshIndex();
    setNotice(
      name === 'test'
        ? 'Test email accepted for sending to your sign-in email address.'
        : 'Sequence updated.'
    );
  }
  async function showPreview(launch: boolean) {
    if (!detail) return;
    const data = await api<{ result: Preview }>(`/api/sequences/${detail.sequence.id}/actions`, {
      method: 'POST',
      body: JSON.stringify({ action: 'preview' }),
    });
    if (!data.result.length)
      throw new Error('Select at least one recipient, then save your draft.');
    setPreview(data.result);
    setPreviewIndex(0);
    setReviewLaunch(launch);
  }
  async function createGraph(graph: SequenceGraph, name: string, from?: SequenceDraft) {
    const base = from ?? blank();
    setChooser(false);
    const created = await api<SequenceRecord>('/api/sequences/graph', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'graph', name, provider: base.provider, eventName: base.eventName, timezone: base.timezone,
        startHour: base.startHour, endHour: base.endHour, weekdays: base.weekdays, dailyLimit: base.dailyLimit,
        graph, recipients: from?.recipients ?? [],
      }),
    });
    await refreshIndex();
    setDetail(null);
    setDirty(false);
    setGraphId(created.id);
    if (from) setNotice('Created a conditional copy. The original simple sequence is unchanged.');
  }
  async function deleteSequence() {
    if (!detail) return;
    const id = detail.sequence.id;
    await api(`/api/sequences/${id}`, { method: 'DELETE' });
    setIndex(current => current ? {...current, sequences: current.sequences.filter(s => s.id !== id)} : current);
    setDetail(null);
    setDraft(blank());
    setDirty(false);
    setPreview(null);
    setTab('Overview');
    setNotice('Sequence deleted. Queued follow-ups have stopped.');
  }
  const recipients = detail?.recipients ?? [];
  return (
    <div className="min-h-full space-y-5 bg-slate-50/50 p-4 text-slate-900 dark:bg-[#0a0e1a] dark:text-slate-100 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Sequence Studio</h1>
          <p className="mt-1 text-sm text-slate-500">
            Personal email follow-ups, with the next step already planned.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await refreshIndex();
                if (detail && !dirty) await load(detail.sequence.id);
              })
            }
          >
            <RefreshCw size={16} />
            Refresh
          </button>
          <button
            className={primary}
            disabled={busy || !canManage}
            onClick={() => {
              if (discardOkay()) {
                setError('');
                setChooser(true);
              }
            }}
          >
            <Plus size={16} />
            New sequence
          </button>
        </div>
      </header>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/20"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}
      {!graphId && <SequenceSetup draft={draft} saved={Boolean(detail) && !dirty} editable={editable && !busy} databaseReady={Boolean(index)} onSelect={provider => change({ provider })} onStatus={syncSetup} />}
      {index && !index.dispatcherEnabled && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
          Scheduled sending is not enabled yet. You can save drafts, preview messages, and send a
          test to yourself. Your administrator needs to enable the sequence dispatcher before
          launch.
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)]">
        <aside className={`${panel} self-start`}>
          <h2 className="mb-4 font-semibold">Workspace sequences</h2>
          {loading ? (
            <p className="text-sm text-slate-500">Loading sequences…</p>
          ) : !index?.sequences.length ? (
            <p className="text-sm text-slate-500">Your saved sequences will appear here.</p>
          ) : (
            <div className="max-h-[65vh] space-y-2 overflow-y-auto">
              {index.sequences.map((sequence) => (
                <button
                  key={sequence.id}
                  disabled={busy}
                  onClick={() => {
                    if (!discardOkay()) return;
                    if (isGraph(sequence)) {
                      setDetail(null);
                      setDirty(false);
                      setGraphId(sequence.id);
                    } else {
                      setGraphId(null);
                      void run(() => load(sequence.id));
                    }
                  }}
                  className={`w-full rounded-xl border p-3 text-left ${detail?.sequence.id === sequence.id || graphId === sequence.id ? 'border-indigo-300 bg-indigo-50 dark:bg-indigo-950/30' : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                >
                  <span className="block truncate text-sm font-semibold">{sequence.name}</span>
                  <span className="mt-1 block text-xs capitalize text-slate-500">
                    {sequence.status} · {names[sequence.config.provider]}
                    {isGraph(sequence) && ' · conditional'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </aside>
        {graphId ? (
          <main className="min-w-0">
            <SequenceGraphEditor
              key={graphId} id={graphId} senders={index?.senders ?? []} dispatcherEnabled={Boolean(index?.dispatcherEnabled)}
              onBack={() => { setGraphId(null); setDraft(blank()); setTab('Overview'); }}
              onChanged={() => void refreshIndex().catch(() => undefined)}
              onOpen={(id) => setGraphId(id)}
            />
          </main>
        ) : (
        <main className="min-w-0 space-y-4">
          <div className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <input
                  aria-label="Sequence name"
                  className="w-full bg-transparent text-xl font-semibold outline-none disabled:opacity-70"
                  value={draft.name}
                  disabled={!editable || busy}
                  onChange={(e) => change({ name: e.target.value })}
                />
                <p className="mt-1 text-xs text-slate-500">
                  {detail?.sequence.status ?? 'Unsaved draft'}
                  {dirty ? ' · Unsaved changes' : ''} · {draft.steps.length} email steps
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {editable && (
                  <button className={primary} disabled={busy} onClick={() => void run(save)}>
                    <Save size={15} />
                    Save draft
                  </button>
                )}
                {editable && detail && (
                  <button
                    className={button}
                    disabled={busy}
                    title="Creates a conditional copy you can branch; this simple sequence stays as it is"
                    onClick={() => void run(() => createGraph(linearToGraph(draft.steps), `${draft.name.slice(0, 100)} (conditional)`, draft))}
                  >
                    <GitBranch size={15} />
                    Make conditional
                  </button>
                )}
                {detail && own && canManage && (
                  <>
                    <button
                      className={button}
                      disabled={busy || dirty}
                      onClick={() => void run(() => showPreview(false))}
                    >
                      Preview
                    </button>
                    <button
                      className={button}
                      disabled={busy || dirty}
                      onClick={() => void run(() => action('duplicate'))}
                    >
                      <Copy size={15} />
                      Duplicate
                    </button>
                    <button
                      className={`${button} text-red-600 dark:text-red-400`}
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Delete "${detail.sequence.name}"? This removes it from Sequence Studio and stops queued follow-ups. An email already being sent may still finish.${dirty ? ' Unsaved changes will be discarded.' : ''}`)) {
                          void run(deleteSequence);
                        }
                      }}
                    >
                      <Trash2 size={15} />
                      Delete
                    </button>
                    {detail.sequence.status === 'draft' && (
                      <button
                        className={primary}
                        disabled={busy || dirty || !index?.dispatcherEnabled}
                        onClick={() => void run(() => showPreview(true))}
                      >
                        <Play size={15} />
                        Review &amp; launch
                      </button>
                    )}
                    {detail.sequence.status === 'active' && (
                      <button
                        className={button}
                        disabled={busy}
                        onClick={() => void run(() => action('pause'))}
                      >
                        <Pause size={15} />
                        Pause
                      </button>
                    )}
                    {detail.sequence.status === 'paused' && (
                      <button
                        className={primary}
                        disabled={busy || !index?.dispatcherEnabled}
                        onClick={() => void run(() => action('resume'))}
                      >
                        <Play size={15} />
                        Resume
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
            <nav
              aria-label="Sequence sections"
              className="mt-5 flex gap-1 overflow-x-auto border-t pt-3 dark:border-slate-700"
            >
              {tabs.map((value) => (
                <button
                  key={value}
                  className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium ${tab === value ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                  onClick={() => setTab(value)}
                >
                  {value}
                </button>
              ))}
            </nav>
          </div>
          {tab === 'Overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                  ['Recipients', recipients.length || draft.recipients.length],
                  ['Completed', recipients.filter((r) => r.status === 'completed').length],
                  ['Responses', recipients.filter((r) => r.status === 'replied').length],
                  ['Needs review', recipients.filter((r) => r.status === 'review').length],
                ].map(([label, value]) => (
                  <div key={label} className={panel}>
                    <p className="text-xs text-slate-500">{label}</p>
                    <p className="mt-2 text-2xl font-bold">{value}</p>
                  </div>
                ))}
              </div>
              <div className={panel}>
                <h2 className="font-semibold">Your follow-up plan</h2>
                <ol className="mt-4 space-y-3">
                  {draft.steps.map((step, i) => (
                    <li key={i} className="flex items-start gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-sm text-indigo-600 dark:bg-indigo-950">
                        {i + 1}
                      </span>
                      <div>
                        <p className="text-sm font-medium">{step.subject || 'Untitled email'}</p>
                        <p className="text-xs text-slate-500">
                          {step.waitDays
                            ? `Wait ${step.waitDays} day(s) ${i ? 'after the previous email' : 'after launch'}`
                            : 'At the next available sending time'}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="mt-5 text-sm text-slate-500">
                  Incoming mail from a recipient stops further follow-ups. An in-flight email may
                  finish after you pause. Each follow-up is a separate email.
                </p>
              </div>
            </div>
          )}
          {tab === 'Steps' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-500">
                Personalize with {'{{firstName}}'}, {'{{companyName}}'}, or {'{{eventName}}'}.
                Preview checks these against selected recipients.
              </p>
              <fieldset disabled={!editable || busy} className="space-y-4">
                {draft.steps.map((step, i) => (
                  <div key={i} className={panel}>
                    <div className="mb-4 flex items-center justify-between">
                      <h2 className="flex items-center gap-2 font-semibold">
                        <Mail size={17} />
                        Email {i + 1}
                      </h2>
                      <button
                        aria-label={`Remove email ${i + 1}`}
                        className={button}
                        disabled={draft.steps.length === 1 || !editable || busy}
                        onClick={() => change({ steps: draft.steps.filter((_, j) => j !== i) })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <label className="mb-4 flex items-center gap-2 text-sm">
                      Wait{' '}
                      <input
                        aria-label={`Wait days before email ${i + 1}`}
                        type="number"
                        min={0}
                        max={90}
                        className={`${input} !w-20`}
                        value={step.waitDays}
                        onChange={(e) =>
                          change({
                            steps: draft.steps.map((s, j) =>
                              j === i ? { ...s, waitDays: Number(e.target.value) } : s
                            ),
                          })
                        }
                      />{' '}
                      days {i ? 'after the previous email' : 'after launch'}
                    </label>
                    <label className="block text-sm">
                      Subject
                      <input
                        className={`${input} mt-1`}
                        value={step.subject}
                        onChange={(e) =>
                          change({
                            steps: draft.steps.map((s, j) =>
                              j === i ? { ...s, subject: e.target.value } : s
                            ),
                          })
                        }
                      />
                    </label>
                    <label className="mt-3 block text-sm">
                      Message
                      <textarea
                        rows={7}
                        className={`${input} mt-1 resize-y`}
                        value={step.body}
                        onChange={(e) =>
                          change({
                            steps: draft.steps.map((s, j) =>
                              j === i ? { ...s, body: e.target.value } : s
                            ),
                          })
                        }
                      />
                    </label>
                    <p className="mt-2 text-xs text-slate-500">
                      A reply-to-stop instruction is added to every message.
                    </p>
                  </div>
                ))}
                <button
                  className={button}
                  disabled={!editable || busy || draft.steps.length >= 10}
                  onClick={() =>
                    change({
                      steps: [
                        ...draft.steps,
                        {
                          waitDays: 2,
                          subject: 'Following up, {{firstName}}',
                          body: 'Hi {{firstName}},\n\nJust following up on my previous email. Would a short conversation be helpful?',
                        },
                      ],
                    })
                  }
                >
                  <Plus size={16} />
                  Add follow-up email
                </button>
              </fieldset>
            </div>
          )}
          {tab === 'Recipients' && (
            <div className={panel}>
              <h2 className="font-semibold">
                {editable ? 'Choose CRM leads and contacts' : 'Enrolled recipients'}
              </h2>
              {editable ? (
                <>
                  <input
                    aria-label="Search recipients"
                    className={`${input} my-4`}
                    placeholder="Search name, company or email"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <p className="mb-3 text-xs text-slate-500">
                    {draft.recipients.length} selected · Duplicate addresses are combined at launch.
                    Showing up to 50 leads and 50 contacts; search to find more.
                  </p>
                  <div className="max-h-96 divide-y overflow-y-auto dark:divide-slate-700">
                    {candidates.map((candidate) => {
                      const selected = draft.recipients.some(
                        (r) => r.kind === candidate.kind && r.id === candidate.sourceId
                      );
                      return (
                        <label
                          key={`${candidate.kind}:${candidate.sourceId}`}
                          className="flex cursor-pointer items-center gap-3 py-3"
                        >
                          <input
                            type="checkbox"
                            disabled={busy || (!selected && draft.recipients.length >= 500)}
                            checked={selected}
                            onChange={() =>
                              change({
                                recipients: selected
                                  ? draft.recipients.filter(
                                      (r) =>
                                        !(r.kind === candidate.kind && r.id === candidate.sourceId)
                                    )
                                  : [
                                      ...draft.recipients,
                                      { kind: candidate.kind, id: candidate.sourceId },
                                    ],
                              })
                            }
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">
                              {candidate.firstName || candidate.email}
                              {candidate.companyName ? ` · ${candidate.companyName}` : ''}
                            </span>
                            <span className="block truncate text-xs text-slate-500">
                              {candidate.email} · {candidate.kind}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                    {!candidates.length && (
                      <p className="py-5 text-sm text-slate-500">
                        No matching leads or contacts with email addresses.
                      </p>
                    )}
                  </div>
                  <button
                    className={`${button} mt-3`}
                    disabled={busy || !draft.recipients.length}
                    onClick={() => change({ recipients: [] })}
                  >
                    Clear selection
                  </button>
                </>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-xs text-slate-500">
                        <th className="py-2">Recipient</th>
                        <th>Status</th>
                        <th>Next action</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {recipients.map((recipient) => (
                        <tr key={recipient.id} className="border-t align-top dark:border-slate-700">
                          <td className="py-3 pr-3">
                            {recipient.data.email}
                            <p className="mt-1 max-w-xs text-xs text-slate-500">{recipient.note}</p>
                          </td>
                          <td className="py-3 pr-3 capitalize">{recipient.status}</td>
                          <td className="py-3 pr-3 text-xs">
                            {['active', 'processing'].includes(recipient.status)
                              ? `Email ${recipient.stepIndex + 1} · ${displayDate(recipient.nextAt)}`
                              : '—'}
                          </td>
                          <td className="space-x-2 py-3">
                            {canManage && own && (
                              <>
                                <button
                                  className={button}
                                  disabled={
                                    busy ||
                                    ['stopped', 'completed', 'replied'].includes(recipient.status)
                                  }
                                  onClick={() => void run(() => action('stop', recipient.id))}
                                >
                                  Stop
                                </button>
                                <button
                                  className={button}
                                  disabled={busy}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `Stop ${recipient.data.email} across all workspace sequences and prevent future enrollment?`
                                      )
                                    )
                                      void run(() => action('suppress', recipient.id));
                                  }}
                                >
                                  Suppress
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!recipients.length && (
                    <p className="py-5 text-sm text-slate-500">
                      Recipients are enrolled when the sequence launches.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          {tab === 'Activity' && (
            <div className={panel}>
              <h2 className="font-semibold">Delivery activity</h2>
              <p className="mt-1 text-xs text-slate-500">
                Accepted means provider acceptance, not confirmed delivery. Latest 200 attempts.
              </p>
              <div className="mt-4 divide-y dark:divide-slate-700">
                {detail?.activity.map((item) => (
                  <div key={item.id} className="py-3">
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                      <span className="font-medium">
                        {item.email} · Email {item.stepIndex + 1}
                      </span>
                      <span className="capitalize">{item.status}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {displayDate(item.updatedAt)} · {item.note || 'Checking sending conditions'}
                    </p>
                  </div>
                ))}
                {!detail?.activity.length && (
                  <p className="py-5 text-sm text-slate-500">No sending activity yet.</p>
                )}
              </div>
            </div>
          )}
          {tab === 'Settings' && (
            <div className={panel}>
              <fieldset disabled={!editable || busy} className="grid gap-5 md:grid-cols-2">
                <label className="text-sm">
                  Connected sender
                  <select
                    className={`${input} mt-1`}
                    value={draft.provider}
                    onChange={(e) =>
                      change({ provider: e.target.value as SequenceDraft['provider'] })
                    }
                  >
                    {(['gmail', 'outlook', 'microsoft365'] as const).map((provider) => {
                      const sender = index?.senders.find((s) => s.provider === provider);
                      return (
                        <option key={provider} value={provider}>
                          {names[provider]} — {sender?.email ?? 'Not connected'}
                          {sender?.ready ? '' : ' (needs read/send access)'}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label className="text-sm">
                  Event name (for personalization)
                  <input
                    className={`${input} mt-1`}
                    value={draft.eventName}
                    onChange={(e) => change({ eventName: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  Timezone
                  <input
                    className={`${input} mt-1`}
                    placeholder="Asia/Kolkata"
                    value={draft.timezone}
                    onChange={(e) => change({ timezone: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  Sender limit per rolling 24 hours
                  <input
                    className={`${input} mt-1`}
                    type="number"
                    min={1}
                    max={500}
                    value={draft.dailyLimit}
                    onChange={(e) => change({ dailyLimit: Number(e.target.value) })}
                  />
                </label>
                <label className="text-sm">
                  Start hour (0–23)
                  <input
                    className={`${input} mt-1`}
                    type="number"
                    min={0}
                    max={23}
                    value={draft.startHour}
                    onChange={(e) => change({ startHour: Number(e.target.value) })}
                  />
                </label>
                <label className="text-sm">
                  End hour (1–24)
                  <input
                    className={`${input} mt-1`}
                    type="number"
                    min={1}
                    max={24}
                    value={draft.endHour}
                    onChange={(e) => change({ endHour: Number(e.target.value) })}
                  />
                </label>
                <div className="md:col-span-2">
                  <p className="mb-2 text-sm">Sending days</p>
                  <div className="flex flex-wrap gap-3">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, i) => (
                      <label key={day} className="flex items-center gap-1 text-sm">
                        <input
                          type="checkbox"
                          checked={draft.weekdays.includes(i)}
                          onChange={() =>
                            change({
                              weekdays: draft.weekdays.includes(i)
                                ? draft.weekdays.filter((d) => d !== i)
                                : [...draft.weekdays, i],
                            })
                          }
                        />
                        {day}
                      </label>
                    ))}
                  </div>
                </div>
              </fieldset>
              <p className="mt-5 text-sm text-slate-500">
                Manage your mailbox in{' '}
                <a className="text-indigo-600 underline" href="/app/integrations">
                  Integrations
                </a>
                . Launched sequences keep their original sender and content; duplicate one to make
                changes.
              </p>
            </div>
          )}
        </main>
        )}
      </div>
      {preview && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setPreview(null);
          }}
        >
          <DialogContent
            className={`${panel} max-h-[85vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto shadow-xl`}
          >
            <div className="pr-10">
              <DialogTitle className="text-lg font-semibold">
                {reviewLaunch ? 'Review before launch' : 'Email preview'}
              </DialogTitle>
            </div>
            <DialogDescription className="my-3 text-sm text-slate-500">
              {preview.length} unique recipients · {draft.steps.length} email steps ·{' '}
              {names[draft.provider]}. Sending follows your configured hours and daily limit.
            </DialogDescription>
            {error && (
              <p role="alert" className="mb-3 text-sm text-red-600">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="mb-3 text-sm text-emerald-600">
                {notice}
              </p>
            )}
            <select
              aria-label="Preview recipient"
              className={input}
              value={previewIndex}
              onChange={(e) => setPreviewIndex(Number(e.target.value))}
            >
              {preview.map((item, i) => (
                <option key={item.recipient.email} value={i}>
                  {item.recipient.email}
                </option>
              ))}
            </select>
            <div className="my-4 space-y-4">
              {preview[previewIndex]?.steps.map((step, i) => (
                <article key={i} className="rounded-xl border p-4 dark:border-slate-700">
                  <p className="text-xs text-slate-500">Email {i + 1}</p>
                  <h3 className="mt-1 font-semibold">{step.subject}</h3>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm">{step.body}</p>
                </article>
              ))}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                className={button}
                disabled={busy}
                onClick={() => void run(() => action('test', undefined, previewIndex))}
              >
                Send test to myself
              </button>
              {reviewLaunch && (
                <button
                  className={primary}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await action('launch');
                      setPreview(null);
                    })
                  }
                >
                  <Play size={15} />
                  Launch sequence
                </button>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
      <Dialog open={chooser} onOpenChange={setChooser}>
        <DialogContent className="max-w-lg bg-white text-slate-800 dark:bg-[#111B2E] dark:text-slate-100">
          <DialogTitle>New sequence</DialogTitle>
          <DialogDescription>Choose how this sequence decides what happens next.</DialogDescription>
          <div className="mt-2 space-y-2">
            <button className="w-full rounded-xl border border-indigo-300 p-4 text-left hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-500/50 dark:hover:bg-indigo-950/30" disabled={busy}
              onClick={() => void run(() => createGraph(SEQUENCE_TEMPLATE_GRAPH(), 'Event follow-up'))}>
              <span className="flex items-center gap-2 font-semibold"><GitBranch size={16} /> Conditional, from the recommended template <span className="rounded bg-indigo-100 px-1.5 text-[11px] text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200">Recommended</span></span>
              <span className="mt-1 block text-sm text-slate-500">Email, wait, branch on reply, a call task with a done/overdue branch, then a final email or LinkedIn touch.</span>
            </button>
            <button className="w-full rounded-xl border border-slate-200 p-4 text-left hover:bg-slate-50 disabled:opacity-50 dark:border-[#334155] dark:hover:bg-slate-800/40" disabled={busy}
              onClick={() => void run(() => createGraph(BLANK_SEQUENCE_GRAPH(), 'Untitled sequence'))}>
              <span className="flex items-center gap-2 font-semibold"><GitBranch size={16} /> Conditional, blank canvas</span>
              <span className="mt-1 block text-sm text-slate-500">Build your own flow with if/else branches, waits, emails and tasks.</span>
            </button>
            <button className="w-full rounded-xl border border-slate-200 p-4 text-left hover:bg-slate-50 disabled:opacity-50 dark:border-[#334155] dark:hover:bg-slate-800/40" disabled={busy}
              onClick={() => { setChooser(false); setGraphId(null); setDetail(null); setDraft(blank()); setDirty(false); setTab('Steps'); }}>
              <span className="flex items-center gap-2 font-semibold"><ListOrdered size={16} /> Simple email list</span>
              <span className="mt-1 block text-sm text-slate-500">The original step-by-step emails, stopping when someone replies.</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
