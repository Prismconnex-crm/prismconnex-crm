'use client';

import { CopyPlus, Eye, Trash2, X } from 'lucide-react';
import type { GraphNodeLike } from '@/lib/automation/graph';
import type { ConditionGroup } from '@/models/automation';
import { SEQUENCE_CONDITION_FIELDS, SEQUENCE_START, TASK_NODE_TYPES, type SequenceNodeConfig, type TaskConfig } from '@/models/sequence-graph';
import { SEQUENCE_PERSONALIZATION_VARIABLES } from '@/lib/automation/personalize';
import { isEventDelay } from '@/lib/sequences/graph';
import { sequenceKindOf, sequenceLabelOf } from '@/lib/sequences/canvas';
import { KIND_STYLES } from '@/lib/automation/canvas';
import { ConditionEditor, Fallbacks, MemberSelect, Select, VariablePicker } from '@/components/automation/node-inspector';
import { Field, button, input, type Member } from '@/components/automation/ui';
import { EmailEditor } from './email-editor';

type Props = {
  node: GraphNodeLike; readOnly: boolean; members: Member[];
  /** The sequence has an event date, so event-relative waits can run. */
  hasEvent: boolean;
  onChange: (config: unknown) => void; onDelete: () => void; onClose: () => void; onDuplicate: () => void;
  /** Opens the preview / test-send dialog on this email step. */
  onPreview: (nodeId: string) => void;
};

const TASK_HELP: Record<string, string> = {
  manual_email_task: 'The rep writes and sends this email personally. A task is created; nothing is sent automatically.',
  call_task: 'Creates a call task for the rep. Turn on waiting to branch on whether the call happened.',
  linkedin_task: 'LinkedIn steps are manual: the rep gets a task. Nothing is sent to LinkedIn automatically.',
  meeting_task: 'A task to book a meeting, e.g. share {{MeetingLink}} on a call. A booked meeting is detected from your connected calendar.',
  internal_task: 'A follow-up task for you or a teammate, e.g. to review the account.',
};

const FIELD_HELP = 'Replied, Bounced and Out-of-office read the sending mailbox (bounces: a non-delivery report for this address in the sending mailbox, Gmail or Outlook). Meeting booked checks the connected calendar for an event with this person. Last task is the outcome of the most recent waiting task. Unknown data never counts as yes.';

export function SequenceNodeInspector({ node, readOnly, members, hasEvent, onChange, onDelete, onClose, onDuplicate, onPreview }: Props) {
  const c = node.config as Record<string, unknown>;
  const set = (patch: Record<string, unknown>) => onChange({ ...c, ...patch });
  const style = KIND_STYLES[sequenceKindOf(node.type)];
  const isTask = (TASK_NODE_TYPES as readonly string[]).includes(node.type);

  return (
    <aside className="flex w-full shrink-0 flex-col border-t border-slate-200 md:w-[360px] md:border-l md:border-t-0 dark:border-[#22304A]" aria-label="Step settings">
      <div className="flex items-center gap-2 border-b border-slate-200 p-3 dark:border-[#22304A]">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: style.dot }} aria-hidden />
        <h3 className="flex-1 text-[14px] font-semibold text-slate-800 dark:text-slate-100">{sequenceLabelOf(node.type)}</h3>
        <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Close step settings"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {node.type === SEQUENCE_START && <p className="text-[13px] text-slate-500">Recipients enter here when you enroll them, when the sequence activates with chosen recipients, or when an automation enrolls a lead.</p>}

        {node.type === 'condition' && (
          <>
            <p className="text-[12px] text-slate-500">{FIELD_HELP}</p>
            <ConditionEditor group={node.config as ConditionGroup} disabled={readOnly} fields={SEQUENCE_CONDITION_FIELDS} onChange={(g) => onChange(g)} />
          </>
        )}

        {node.type === 'delay' && (() => {
          const event = isEventDelay(c);
          return (
            <>
              <Field title="Wait type">
                <Select value={event ? 'event' : 'duration'} options={['duration', 'event'] as const}
                  labels={{ duration: 'For a length of time', event: 'Until a day relative to the event' }} disabled={readOnly} ariaLabel="Wait type"
                  onChange={(mode) => onChange(mode === 'event' ? { mode: 'event', offsetDays: -7, hour: 9 } : { amount: 2, unit: 'days' })} />
              </Field>
              {event ? (
                <>
                  <div className="flex gap-2">
                    <Field title="Days from the event" hint="-14 = two weeks before, 0 = event day, 2 = two days after">
                      <input type="number" min={-365} max={365} className={input} disabled={readOnly} value={String(c.offsetDays)}
                        onChange={(e) => set({ offsetDays: Math.min(365, Math.max(-365, Math.trunc(Number(e.target.value)) || 0)) })} />
                    </Field>
                    <Field title="At hour">
                      <input type="number" min={0} max={23} className={input} disabled={readOnly} value={String(c.hour)}
                        onChange={(e) => set({ hour: Math.min(23, Math.max(0, Math.trunc(Number(e.target.value)) || 0)) })} />
                    </Field>
                  </div>
                  <p className={`rounded-lg p-2 text-[12px] ${hasEvent ? 'bg-slate-50 text-slate-600 dark:bg-[#0B1424] dark:text-slate-400' : 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200'}`}>
                    {hasEvent
                      ? 'Counted from the event start date in Settings, in the sequence timezone. If the date changes, waiting recipients follow the new date. A point already passed continues at once.'
                      : 'Choose the event and its start date in Settings before activating.'}
                  </p>
                </>
              ) : (
                <div className="flex gap-2">
                  <Field title="Wait"><input type="number" min={1} max={365} className={input} disabled={readOnly} value={String(c.amount)} onChange={(e) => set({ amount: Math.min(365, Math.max(1, Number(e.target.value) || 1)) })} /></Field>
                  <Field title="Unit"><Select value={c.unit as 'minutes' | 'hours' | 'days'} options={['minutes', 'hours', 'days'] as const} disabled={readOnly} onChange={(unit) => set({ unit })} ariaLabel="Unit" /></Field>
                </div>
              )}
            </>
          );
        })()}

        {node.type === 'send_email' && (() => {
          const e = node.config as SequenceNodeConfig<'send_email'>;
          return (
            <>
              <EmailEditor label={e.variantB ? 'Variant A' : undefined} subject={e.subject} body={e.body} disabled={readOnly} onChange={(p) => set(p)} />
              {e.variantB ? (
                <div className="rounded-lg border border-violet-200 p-2 dark:border-violet-500/30">
                  <EmailEditor label="Variant B" subject={e.variantB.subject} body={e.variantB.body} disabled={readOnly} onChange={(p) => set({ variantB: { ...e.variantB!, ...p } })} />
                  {!readOnly && <button type="button" className="mt-2 text-[12px] font-medium text-red-600 hover:underline" onClick={() => { const { variantB: _b, ...rest } = e; void _b; onChange(rest); }}>Remove variant B</button>}
                </div>
              ) : !readOnly && (
                <button type="button" className={`${button} w-full`} onClick={() => set({ variantB: { subject: e.subject, body: e.body } })}>Add an A/B variant</button>
              )}
              {e.variantB && <p className="text-[12px] text-slate-500">Each recipient gets A or B (about half each), always the same one. Analytics compares replies per variant.</p>}
              <Fallbacks value={e.fallbacks} disabled={readOnly} onChange={(fallbacks) => set({ fallbacks })} />
              <button type="button" className={`${button} w-full`} onClick={() => onPreview(node.id)}><Eye className="h-4 w-4" /> Preview and send a test</button>
              <p className="rounded-lg bg-slate-50 p-2 text-[12px] text-slate-600 dark:bg-[#0B1424] dark:text-slate-400">Sent from the sequence mailbox within its sending hours and limits. An unsubscribe link (or a reply-to-stop line) is added automatically. If the provider&apos;s answer is unclear, the email goes to review and is never sent twice.</p>
            </>
          );
        })()}

        {isTask && (() => {
          const t = node.config as TaskConfig;
          return (
            <>
              <p className="text-[12px] text-slate-500">{TASK_HELP[node.type]}</p>
              <Field title="Task title">
                <input className={input} disabled={readOnly} value={t.title} maxLength={200} onChange={(ev) => set({ title: ev.target.value })} />
                <VariablePicker disabled={readOnly} variables={SEQUENCE_PERSONALIZATION_VARIABLES} onPick={(v) => set({ title: `${t.title}${v}` })} />
              </Field>
              <Field title={node.type === 'manual_email_task' ? 'What to write (optional)' : 'Note (optional)'}><input className={input} disabled={readOnly} value={t.note ?? ''} maxLength={300} onChange={(ev) => set({ note: ev.target.value || undefined })} /></Field>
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

        {node.type === 'notify' && (() => {
          const n = node.config as SequenceNodeConfig<'notify'>;
          return (
            <>
              <p className="text-[12px] text-slate-500">An in-app notification for your team. Nothing is sent to the prospect.</p>
              <Field title="Message">
                <input className={input} disabled={readOnly} value={n.message} maxLength={300} onChange={(ev) => set({ message: ev.target.value })} />
                <VariablePicker disabled={readOnly} variables={SEQUENCE_PERSONALIZATION_VARIABLES} onPick={(v) => set({ message: `${n.message}${v}` })} />
              </Field>
              <Field title="Notify">
                <Select value={n.recipient} options={['owner', 'user'] as const} labels={{ owner: 'Sequence owner', user: 'A team member' }} disabled={readOnly} onChange={(recipient) => set({ recipient, userId: recipient === 'owner' ? undefined : n.userId })} ariaLabel="Notify" />
              </Field>
              {n.recipient === 'user' && <MemberSelect value={n.userId} members={members} disabled={readOnly} onChange={(userId) => set({ userId })} />}
            </>
          );
        })()}

        {node.type === 'stop' && <p className="text-[13px] text-slate-500">The recipient finishes the sequence here and counts as completed.</p>}
      </div>
      {!readOnly && node.type !== SEQUENCE_START && (
        <div className="flex items-center gap-4 border-t border-slate-200 p-3 dark:border-[#22304A]">
          <button type="button" onClick={onDuplicate} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-600 hover:underline dark:text-slate-300"><CopyPlus className="h-4 w-4" /> Duplicate</button>
          <button type="button" onClick={onDelete} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-red-600 hover:underline"><Trash2 className="h-4 w-4" /> Delete step</button>
        </div>
      )}
    </aside>
  );
}
