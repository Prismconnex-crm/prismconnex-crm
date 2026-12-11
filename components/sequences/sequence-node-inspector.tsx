'use client';

import { Trash2, X } from 'lucide-react';
import type { GraphNodeLike } from '@/lib/automation/graph';
import type { ConditionGroup } from '@/models/automation';
import { SEQUENCE_CONDITION_FIELDS, SEQUENCE_START, type SequenceNodeConfig, type TaskConfig } from '@/models/sequence-graph';
import { sequenceKindOf, sequenceLabelOf } from '@/lib/sequences/canvas';
import { KIND_STYLES } from '@/lib/automation/canvas';
import { ConditionEditor, Fallbacks, MemberSelect, Select, VariablePicker } from '@/components/automation/node-inspector';
import { Field, input, type Member } from '@/components/automation/ui';

type Props = {
  node: GraphNodeLike; readOnly: boolean; members: Member[];
  onChange: (config: unknown) => void; onDelete: () => void; onClose: () => void;
};

const TASK_HELP: Record<string, string> = {
  call_task: 'Creates a call task for the rep. Turn on waiting to branch on whether the call happened.',
  linkedin_task: 'LinkedIn steps are manual: the rep gets a task. Nothing is sent to LinkedIn automatically.',
  internal_task: 'A task for you or a teammate, e.g. to review the account.',
};

export function SequenceNodeInspector({ node, readOnly, members, onChange, onDelete, onClose }: Props) {
  const c = node.config as Record<string, unknown>;
  const set = (patch: Record<string, unknown>) => onChange({ ...c, ...patch });
  const style = KIND_STYLES[sequenceKindOf(node.type)];

  return (
    <aside className="flex w-[340px] shrink-0 flex-col border-l border-slate-200 dark:border-[#22304A]" aria-label="Step settings">
      <div className="flex items-center gap-2 border-b border-slate-200 p-3 dark:border-[#22304A]">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: style.dot }} aria-hidden />
        <h3 className="flex-1 text-[14px] font-semibold text-slate-800 dark:text-slate-100">{sequenceLabelOf(node.type)}</h3>
        <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Close step settings"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {node.type === SEQUENCE_START && <p className="text-[13px] text-slate-500">Recipients enter here when you enroll them, when the sequence activates with chosen recipients, or when an automation enrolls a lead.</p>}

        {node.type === 'condition' && (
          <>
            <p className="text-[12px] text-slate-500"><b>Replied</b> checks the owner&apos;s mailbox for mail from this person since they enrolled. <b>Last task</b> is the outcome of the most recent waiting task.</p>
            <ConditionEditor group={node.config as ConditionGroup} disabled={readOnly} fields={SEQUENCE_CONDITION_FIELDS} onChange={(g) => onChange(g)} />
          </>
        )}

        {node.type === 'delay' && (
          <div className="flex gap-2">
            <Field title="Wait"><input type="number" min={1} max={365} className={input} disabled={readOnly} value={String(c.amount)} onChange={(e) => set({ amount: Math.min(365, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
            <Field title="Unit"><Select value={c.unit as 'minutes' | 'hours' | 'days'} options={['minutes', 'hours', 'days'] as const} disabled={readOnly} onChange={(unit) => set({ unit })} ariaLabel="Unit" /></Field>
          </div>
        )}

        {node.type === 'send_email' && (() => {
          const e = node.config as SequenceNodeConfig<'send_email'>;
          return (
            <>
              <Field title="Subject">
                <input className={input} disabled={readOnly} value={e.subject} onChange={(ev) => set({ subject: ev.target.value.replace(/[\r\n]/g, ' ') })} />
                <VariablePicker disabled={readOnly} onPick={(v) => set({ subject: `${e.subject}${v}` })} />
              </Field>
              <Field title="Message" hint="Plain text. A short opt-out line is added automatically.">
                <textarea className={`${input} min-h-[160px]`} disabled={readOnly} value={e.body} onChange={(ev) => set({ body: ev.target.value })} />
                <VariablePicker disabled={readOnly} onPick={(v) => set({ body: `${e.body}${v}` })} />
              </Field>
              <Fallbacks value={e.fallbacks} disabled={readOnly} onChange={(fallbacks) => set({ fallbacks })} />
              <p className="rounded-lg bg-slate-50 p-2 text-[12px] text-slate-600 dark:bg-[#0B1424] dark:text-slate-400">Sent from the owner&apos;s connected mailbox within the sending hours and daily limit in Settings. If the provider&apos;s answer is unclear the email is marked for review and never sent twice.</p>
            </>
          );
        })()}

        {(node.type === 'call_task' || node.type === 'linkedin_task' || node.type === 'internal_task') && (() => {
          const t = node.config as TaskConfig;
          return (
            <>
              <p className="text-[12px] text-slate-500">{TASK_HELP[node.type]}</p>
              <Field title="Task title">
                <input className={input} disabled={readOnly} value={t.title} onChange={(ev) => set({ title: ev.target.value })} />
                <VariablePicker disabled={readOnly} onPick={(v) => set({ title: `${t.title}${v}` })} />
              </Field>
              <Field title="Note (optional)"><input className={input} disabled={readOnly} value={t.note ?? ''} maxLength={300} onChange={(ev) => set({ note: ev.target.value || undefined })} /></Field>
              <Field title="Due in (days)"><input type="number" min={0} max={30} className={input} disabled={readOnly} value={String(t.dueInDays)} onChange={(ev) => set({ dueInDays: Math.min(30, Math.max(0, Number(ev.target.value) || 0)) })} /></Field>
              <Field title="Assign to">
                <Select value={t.assignee} options={['owner', 'user'] as const} labels={{ owner: 'Sequence owner', user: 'A team member' }} disabled={readOnly} onChange={(assignee) => set({ assignee, userId: assignee === 'owner' ? undefined : t.userId })} ariaLabel="Assign to" />
              </Field>
              {t.assignee === 'user' && <MemberSelect value={t.userId} members={members} disabled={readOnly} onChange={(userId) => set({ userId })} />}
              <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-[12px] text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                <input type="checkbox" className="mt-0.5" disabled={readOnly} checked={Boolean(t.waitForCompletion)} onChange={(ev) => set({ waitForCompletion: ev.target.checked })} />
                <span><b>Wait until done or overdue</b>: the recipient pauses here. Follow with an If / else on <i>Last task</i> to branch on the outcome.</span>
              </label>
            </>
          );
        })()}

        {node.type === 'stop' && <p className="text-[13px] text-slate-500">The recipient finishes the sequence here.</p>}
      </div>
      {!readOnly && node.type !== SEQUENCE_START && (
        <div className="border-t border-slate-200 p-3 dark:border-[#22304A]">
          <button type="button" onClick={onDelete} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-red-600 hover:underline"><Trash2 className="h-4 w-4" /> Delete step</button>
        </div>
      )}
    </aside>
  );
}
