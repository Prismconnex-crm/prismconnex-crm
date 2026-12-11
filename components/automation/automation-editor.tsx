'use client';
import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { AUTOMATION_TEMPLATES, AutomationInputSchema, type AutomationInput, type AutomationTrigger } from '@/models/automation';
import { LEAD_SOURCES, LEAD_STATUSES } from '@/models/lead';
import { matchesRule, previewNotification } from '@/lib/automation/rules';

const field = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-[#334155] dark:bg-[#0B1220]';
const button = 'inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50 dark:border-slate-600';
export function AutomationEditor({ initial, editing, busy, onClose, onSave }: { initial: AutomationInput; editing: boolean; busy: boolean; onClose: () => void; onSave: (input: AutomationInput) => Promise<void> }) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const [sampleStatus, setSampleStatus] = useState('NEW');
  const [sampleSource, setSampleSource] = useState('MANUAL');
  const [preview, setPreview] = useState<{ title: string; description: string } | null>(null);
  async function submit() {
    const parsed = AutomationInputSchema.safeParse(draft);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message || 'Check the rule fields'); return; }
    try { setError(''); await onSave(parsed.data); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save automation'); }
  }
  function testSample() {
    const sample = { id: 'sample', workspaceId: 'sample', fullName: 'Sample lead', ownerId: 'sample-owner', status: sampleStatus, source: sampleSource, nextFollowUpAt: new Date(Date.now() - 60_000).toISOString(), updatedAt: new Date().toISOString() };
    setPreview(matchesRule(draft, sample) ? previewNotification(draft, sample) : { title: 'No notification', description: 'This sample lead does not match the conditions.' });
  }
  return <Dialog open onOpenChange={value => { if (!value && !busy) onClose(); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl"><DialogTitle>{editing ? 'Edit automation' : 'Create automation'}</DialogTitle><DialogDescription>Choose a trigger and conditions. The action notifies the assigned lead owner inside the CRM.</DialogDescription>
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <fieldset disabled={busy} className="space-y-4">
        <label className="block text-sm">Name<input required maxLength={100} className={field} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="block text-sm">When<select className={field} disabled={editing} value={draft.trigger} onChange={e => { setDraft({ ...draft, trigger: e.target.value as AutomationTrigger }); setPreview(null); }}>{AUTOMATION_TEMPLATES.map(t => <option key={t.trigger} value={t.trigger}>{t.name}</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Lead status condition<select className={field} value={draft.conditions.status || ''} onChange={e => { setDraft({ ...draft, conditions: { ...draft.conditions, status: (e.target.value || undefined) as AutomationInput['conditions']['status'] } }); setPreview(null); }}><option value="">Any status</option>{LEAD_STATUSES.map(s => <option key={s}>{s}</option>)}</select></label><label className="block text-sm">Lead source condition<select className={field} value={draft.conditions.source || ''} onChange={e => { setDraft({ ...draft, conditions: { ...draft.conditions, source: (e.target.value || undefined) as AutomationInput['conditions']['source'] } }); setPreview(null); }}><option value="">Any source</option>{LEAD_SOURCES.map(s => <option key={s}>{s}</option>)}</select></label></div>
        {draft.trigger === 'lead.follow_up_due' && <p className="text-xs text-slate-500">Runs at or after the follow-up date, including overdue leads. Converted, lost and unassigned leads are always excluded.</p>}
        <label className="block text-sm">Save as<select className={field} value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as AutomationInput['status'] })}><option value="draft">Draft</option><option value="active">Active</option><option value="paused">Paused</option></select></label>
        <p className="text-xs text-slate-500">Active rules replace the corresponding default lead alert. Paused rules suppress it. Drafts leave default alerts unchanged. Edits cancel pending runs from the previous version; an action already running may finish.</p>
        <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><h3 className="text-sm font-semibold">Test with a sample lead</h3><p className="mt-1 text-xs text-slate-500">An assigned sample lead with an overdue follow-up. No real notifications are sent.</p><div className="mt-2 grid grid-cols-2 gap-2"><label className="text-xs">Sample status<select className={field} value={sampleStatus} onChange={e => { setSampleStatus(e.target.value); setPreview(null); }}>{LEAD_STATUSES.map(s => <option key={s}>{s}</option>)}</select></label><label className="text-xs">Sample source<select className={field} value={sampleSource} onChange={e => { setSampleSource(e.target.value); setPreview(null); }}>{LEAD_SOURCES.map(s => <option key={s}>{s}</option>)}</select></label></div><button type="button" className={`${button} mt-3`} onClick={testSample}><FlaskConical className="size-4" />Preview notification</button>{preview && <div role="status" className="mt-3 rounded border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900 dark:bg-indigo-950 dark:text-indigo-100"><strong>{preview.title}</strong><p>{preview.description}</p><p className="mt-1 text-xs">Preview only · recipient preferences apply during real runs</p></div>}</div>
      </fieldset>
      <div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={onClose}>Cancel</button><button className={`${button} bg-indigo-600 text-white`} disabled={busy}>{busy ? 'Saving…' : 'Save automation'}</button></div>
    </form>
  </DialogContent></Dialog>;
}
