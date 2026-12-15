'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import type { RecipientSnapshot } from '@/models/sequence';
import type { SequenceGraph } from '@/models/sequence-graph';
import { sequenceLabelOf } from '@/lib/sequences/canvas';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, StatusBadge, button, input, primary, request } from '@/components/automation/ui';

type Rendered = { subject: string; html: string; text: string; missing: string[] };
type EmailPreview = { label: string; variants: { A: Rendered; B?: Rendered } };
type PathPreview = { label: string; status: string; steps: { nodeId: string; nodeType: string; status: string; message: string }[] };
type Ref = { kind: 'lead' | 'contact'; id: string };

type Props = {
  open: boolean; onClose: () => void;
  sequenceId: string; graph: SequenceGraph; canManage: boolean;
  /** Email step to open on; null opens the path preview. */
  initialNodeId: string | null;
  /** Unsaved edits are previewed as they are: the current graph is sent with each request. */
  dirty: boolean;
};

const toggle = 'rounded-md border px-2 py-1 text-[12px]';
const on = 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200';
const off = 'border-slate-200 text-slate-600 dark:border-[#334155] dark:text-slate-300';

export function SequencePreviewDialog({ open, onClose, sequenceId, graph, canManage, initialNodeId, dirty }: Props) {
  const emails = graph.nodes.filter((n) => n.type === 'send_email');
  const [mode, setMode] = useState<'email' | 'path'>(initialNodeId || emails.length ? 'email' : 'path');
  const [nodeId, setNodeId] = useState(initialNodeId ?? emails[0]?.id ?? '');
  const [variant, setVariant] = useState<'A' | 'B'>('A');
  const [query, setQuery] = useState('');
  const [people, setPeople] = useState<RecipientSnapshot[]>([]);
  const [recipient, setRecipient] = useState<Ref | null>(null);
  const [assume, setAssume] = useState({ replied: false, bounced: false, meetingBooked: false, autoReplied: false, lastTask: 'completed' as 'completed' | 'overdue' });
  const [email, setEmail] = useState<EmailPreview | null>(null);
  const [path, setPath] = useState<PathPreview | null>(null);
  const [busy, setBusy] = useState<'load' | 'test' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    setMode(initialNodeId || emails.length ? 'email' : 'path');
    setNodeId(initialNodeId ?? emails[0]?.id ?? '');
    setVariant('A'); setNotice(''); setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialNodeId]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<RecipientSnapshot[]>(`/api/sequences/recipients?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((rows) => setPeople(rows.slice(0, 30))).catch(() => undefined);
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query]);

  // Unsaved edits travel with the request so the preview is what is on screen.
  const draft = dirty ? { graph } : {};
  const load = useCallback(async () => {
    setBusy('load'); setError('');
    try {
      if (mode === 'email') {
        if (!nodeId) { setEmail(null); return; }
        const data = await request<EmailPreview>(`/api/sequences/graph/${sequenceId}/preview`, { method: 'POST', body: JSON.stringify({ mode: 'email', nodeId, recipient: recipient ?? undefined, ...(dirty ? { graph } : {}) }) });
        setEmail(data);
        if (!data.variants.B) setVariant('A');
      } else {
        setPath(await request<PathPreview>(`/api/sequences/graph/${sequenceId}/preview`, { method: 'POST', body: JSON.stringify({ mode: 'path', recipient: recipient ?? undefined, assume, ...(dirty ? { graph } : {}) }) }));
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not build the preview'); }
    finally { setBusy(null); }
  }, [dirty, graph, mode, nodeId, recipient, assume, sequenceId]);

  useEffect(() => { if (open) void load(); }, [open, load]);

  async function sendTest() {
    setBusy('test'); setError(''); setNotice('');
    try {
      const result = await request<{ sentTo: string }>(`/api/sequences/graph/${sequenceId}/test`, { method: 'POST', body: JSON.stringify({ nodeId, recipient: recipient ?? undefined, variant, ...draft }) });
      setNotice(`Test accepted by the provider for ${result.sentTo}. Check that inbox; acceptance is not confirmed delivery.`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send the test'); }
    finally { setBusy(null); }
  }

  const shown = email?.variants[variant] ?? email?.variants.A;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && busy !== 'test') onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto bg-white text-slate-800 dark:bg-[#111B2E] dark:text-slate-100">
        <DialogHeader>
          <DialogTitle className="text-[16px]">Preview</DialogTitle>
          <DialogDescription className="text-[13px] text-slate-500">See exactly what a person receives, or which path they take for given outcomes. Nothing is sent to prospects from here.</DialogDescription>
        </DialogHeader>

        <>
            {dirty && (
              <p role="status" className="rounded-lg bg-amber-50 p-2 text-[12px] text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                Showing your unsaved changes. Save the draft (and publish, if the sequence is live) before people receive them.
              </p>
            )}
            <div className="flex gap-1" role="tablist" aria-label="Preview type">
              <button type="button" role="tab" aria-selected={mode === 'email'} className={`${toggle} ${mode === 'email' ? on : off}`} onClick={() => setMode('email')} disabled={!emails.length}>Email a person receives</button>
              <button type="button" role="tab" aria-selected={mode === 'path'} className={`${toggle} ${mode === 'path' ? on : off}`} onClick={() => setMode('path')}>Path through the flow</button>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              {mode === 'email' && emails.length > 0 && (
                <div className="min-w-[200px] flex-1">
                  <Field title="Email step">
                    <select className={input} value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
                      {emails.map((n, i) => <option key={n.id} value={n.id}>{`Email ${i + 1}: ${(n.config as { subject: string }).subject || 'No subject'}`}</option>)}
                    </select>
                  </Field>
                </div>
              )}
              <div className="min-w-[220px] flex-1">
                <Field title="Preview as" hint={recipient ? undefined : 'A sample person is used until you pick someone.'}>
                  <input className={input} placeholder="Search leads and contacts" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search people to preview as" />
                </Field>
              </div>
            </div>
            {people.length > 0 && (
              <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                <button type="button" className={`${toggle} ${!recipient ? on : off}`} onClick={() => setRecipient(null)}>Sample person</button>
                {people.map((p) => {
                  const active = recipient?.id === p.sourceId && recipient.kind === p.kind;
                  return <button key={`${p.kind}:${p.sourceId}`} type="button" className={`${toggle} ${active ? on : off}`} onClick={() => setRecipient({ kind: p.kind, id: p.sourceId })}>{p.firstName || p.email}{p.companyName ? ` · ${p.companyName}` : ''}</button>;
                })}
              </div>
            )}

            {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-[13px] text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
            {notice && <p role="status" className="rounded-lg bg-emerald-50 p-2 text-[13px] text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">{notice}</p>}
            {busy === 'load' && <p className="flex items-center gap-2 text-[13px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Rendering…</p>}

            {mode === 'email' && !emails.length && <p className="text-[13px] text-slate-500">This sequence has no automatic email steps yet.</p>}
            {mode === 'email' && shown && busy !== 'load' && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                  <span>As <b className="text-slate-700 dark:text-slate-200">{email!.label}</b></span>
                  {email!.variants.B && (
                    <span className="ml-auto flex gap-1">
                      {(['A', 'B'] as const).map((v) => <button key={v} type="button" className={`${toggle} ${variant === v ? on : off}`} onClick={() => setVariant(v)}>Variant {v}</button>)}
                    </span>
                  )}
                </div>
                {shown.missing.length > 0 && (
                  <p className="rounded-lg bg-red-50 p-2 text-[13px] text-red-700 dark:bg-red-500/10 dark:text-red-300">
                    Missing for this person: {shown.missing.map((m) => `{{${m}}}`).join(', ')}. Without a fallback this email is not sent; it goes to review.
                  </p>
                )}
                <div className="rounded-lg border border-slate-200 dark:border-[#22304A]">
                  <p className="border-b border-slate-200 px-3 py-2 text-[13px] dark:border-[#22304A]"><span className="text-slate-500">Subject: </span><b>{shown.subject || '(empty)'}</b></p>
                  {/* Rendered in a sandboxed frame: no scripts, no same-origin access. */}
                  <iframe title="Email preview" sandbox="" srcDoc={shown.html} className="h-[340px] w-full rounded-b-lg bg-white" />
                </div>
                {canManage && (
                  <div className="flex justify-end">
                    <button type="button" className={primary} disabled={busy !== null || shown.missing.length > 0} onClick={() => void sendTest()}
                      title={shown.missing.length ? 'Add fallbacks for the missing fields first' : 'Sends only to your own sign-in address'}>
                      {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test to myself
                    </button>
                  </div>
                )}
              </div>
            )}

            {mode === 'path' && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5" aria-label="Assume these outcomes">
                  {([['replied', 'Replies'], ['autoReplied', 'Out-of-office reply'], ['bounced', 'Bounces'], ['meetingBooked', 'Books a meeting']] as const).map(([key, label]) => (
                    <button key={key} type="button" aria-pressed={assume[key]} className={`${toggle} ${assume[key] ? on : off}`} onClick={() => setAssume((a) => ({ ...a, [key]: !a[key] }))}>{label}</button>
                  ))}
                  <button type="button" className={`${toggle} ${off}`} onClick={() => setAssume((a) => ({ ...a, lastTask: a.lastTask === 'completed' ? 'overdue' : 'completed' }))}>Tasks: {assume.lastTask}</button>
                </div>
                <p className="text-[12px] text-slate-500">Branches only. Stop rules in Settings (stop on reply, meeting or bounce) also apply when the sequence runs.</p>
                {path && busy !== 'load' && (
                  <ol className="space-y-1 border-l-2 border-slate-200 pl-3 dark:border-[#22304A]">
                    {path.steps.map((s, i) => (
                      <li key={`${s.nodeId}-${i}`} className="text-[13px]">
                        <span className="font-medium">{sequenceLabelOf(s.nodeType)}</span>{' '}
                        {s.status === 'branch'
                          ? <span className="text-slate-500">→ takes the <b className="text-slate-700 dark:text-slate-200">{s.message.startsWith('Yes') ? 'Yes' : 'No'}</b> branch</span>
                          : s.status === 'waiting'
                            ? <span className="text-slate-500">· {waitText(s.message)}</span>
                            : <><StatusBadge status={s.status === 'succeeded' ? 'would run' : s.status} /> <span className="text-slate-500">{s.message}</span></>}
                      </li>
                    ))}
                    <li className="text-[13px] text-slate-500">{path.status === 'succeeded' ? 'Finishes the sequence.' : path.status === 'stopped' ? 'Stops here.' : <>Ends: <StatusBadge status={path.status} /></>}</li>
                  </ol>
                )}
              </div>
            )}
        </>
        <div className="mt-2 flex justify-end"><button type="button" className={button} onClick={onClose} disabled={busy === 'test'}>Close</button></div>
      </DialogContent>
    </Dialog>
  );
}

/** "Wait 3 days" → "3 days"; "Wait until <ISO>" → "until <local date and time>". */
function waitText(message: string): string {
  const rest = message.replace(/^Wait\s+/, '');
  const until = /^until (.+)$/.exec(rest);
  if (!until) return rest;
  const at = new Date(until[1]);
  return Number.isNaN(at.getTime()) ? rest : `until ${at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
}
