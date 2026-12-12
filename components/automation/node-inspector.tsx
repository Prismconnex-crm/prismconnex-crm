'use client';

import { Plus, Trash2, X } from 'lucide-react';
import {
  CONDITION_FIELDS, CONDITION_OPERATORS, LEAD_SOURCE_OPTIONS, LEAD_STATUS_OPTIONS, SENSITIVE_ACTIONS,
  type AutomationNode, type ConditionField, type ConditionGroup, type ConditionRule, type NodeConfig,
} from '@/models/automation';
import { PERSONALIZATION_VARIABLES } from '@/lib/automation/personalize';
import { kindOf, labelOf } from '@/lib/automation/canvas';
import { Field, input, type Member, type WebhookOption, type SequenceOption } from './ui';

type Props = {
  node: AutomationNode; readOnly: boolean; members: Member[]; webhooks: WebhookOption[]; sequences?: SequenceOption[];
  onChange: (config: AutomationNode['config']) => void; onDelete: () => void; onClose: () => void;
};

const FIELD_LABELS: Record<string, string> = {
  status: 'Lead status', score: 'Lead score', source: 'Lead source', ownerId: 'Assigned rep', jobTitle: 'Job title',
  companyName: 'Company', country: 'Country', daysSinceUpdate: 'Days since last update', hasEmail: 'Has email',
  replied: 'Prospect replied', lastTask: 'Last task',
};
const OP_LABELS: Record<string, string> = {
  eq: 'is', neq: 'is not', gt: '>', gte: '≥', lt: '<', lte: '≤', contains: 'contains', not_contains: 'does not contain',
  is_empty: 'is empty', is_not_empty: 'is not empty', in: 'is one of',
};

export function Select<T extends string>({ value, options, onChange, disabled, labels, ariaLabel }: {
  value: T | undefined; options: readonly T[]; onChange: (v: T) => void; disabled?: boolean; labels?: Record<string, string>; ariaLabel?: string;
}) {
  return (
    <select className={input} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value as T)} aria-label={ariaLabel}>
      {options.map((o) => <option key={o} value={o}>{labels?.[o] ?? o}</option>)}
    </select>
  );
}

export function MemberSelect({ value, members, onChange, disabled }: { value?: string; members: Member[]; onChange: (id: string) => void; disabled?: boolean }) {
  return (
    <select className={input} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label="Team member">
      <option value="">Choose a member…</option>
      {members.map((m) => <option key={m.userId} value={m.userId}>{m.name} ({m.role.toLowerCase().replace('_', ' ')})</option>)}
    </select>
  );
}

/** Inserts {{Variable}} at the end of the target text. */
export function VariablePicker({ onPick, disabled, variables = PERSONALIZATION_VARIABLES }: { onPick: (v: string) => void; disabled?: boolean; variables?: readonly string[] }) {
  return (
    <div className="mt-1 flex flex-wrap gap-1" aria-label="Insert personalization">
      {variables.map((v) => (
        <button key={v} type="button" disabled={disabled} onClick={() => onPick(`{{${v}}}`)}
          className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50 dark:border-[#334155] dark:text-slate-300">
          {v}
        </button>
      ))}
    </div>
  );
}

export function Fallbacks({ value, onChange, disabled }: { value?: Record<string, string>; onChange: (v: Record<string, string>) => void; disabled?: boolean }) {
  const entries = Object.entries(value ?? {});
  return (
    <Field title="Fallback values" hint="Used when the lead has no value. Without one, the step fails instead of sending “Hi ,”.">
      <div className="space-y-1">
        {entries.map(([k, v]) => (
          <div key={k} className="flex gap-1">
            <span className="w-24 shrink-0 truncate pt-1.5 text-[12px] text-slate-500">{k}</span>
            <input className={input} value={v} disabled={disabled} onChange={(e) => onChange({ ...value, [k]: e.target.value })} aria-label={`Fallback for ${k}`} />
            <button type="button" disabled={disabled} className="p-1 text-slate-400 hover:text-red-500" aria-label={`Remove fallback ${k}`}
              onClick={() => { const next = { ...value }; delete next[k]; onChange(next); }}><X className="h-3.5 w-3.5" /></button>
          </div>
        ))}
        <select className={input} value="" disabled={disabled} aria-label="Add fallback"
          onChange={(e) => e.target.value && onChange({ ...value, [e.target.value]: '' })}>
          <option value="">Add a fallback…</option>
          {PERSONALIZATION_VARIABLES.filter((v) => !(v in (value ?? {}))).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </div>
    </Field>
  );
}

function RuleValue({ rule, onChange, disabled }: { rule: ConditionRule; onChange: (r: ConditionRule) => void; disabled?: boolean }) {
  if (rule.operator === 'is_empty' || rule.operator === 'is_not_empty') return null;
  if (rule.field === 'replied') return <Select value={String(rule.value ?? true) as 'true' | 'false'} options={['true', 'false']} labels={{ true: 'Yes', false: 'No' }} disabled={disabled} onChange={(v) => onChange({ ...rule, value: v === 'true' })} ariaLabel="Value" />;
  if (rule.field === 'lastTask') return <Select value={(rule.value as string) ?? 'completed'} options={['completed', 'overdue'] as const} labels={{ completed: 'was completed', overdue: 'went overdue' }} disabled={disabled} onChange={(v) => onChange({ ...rule, value: v })} ariaLabel="Value" />;
  if (rule.field === 'hasEmail') return <Select value={String(rule.value ?? true) as 'true' | 'false'} options={['true', 'false']} labels={{ true: 'Yes', false: 'No' }} disabled={disabled} onChange={(v) => onChange({ ...rule, value: v === 'true' })} ariaLabel="Value" />;
  const choices = rule.field === 'status' ? LEAD_STATUS_OPTIONS : rule.field === 'source' ? LEAD_SOURCE_OPTIONS : null;
  if (rule.operator === 'in') {
    const list = Array.isArray(rule.value) ? rule.value : [];
    return <input className={input} disabled={disabled} placeholder="Comma-separated" value={list.join(', ')} aria-label="Values"
      onChange={(e) => onChange({ ...rule, value: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />;
  }
  if (choices) return <Select value={(rule.value as string) ?? choices[0]} options={choices} disabled={disabled} onChange={(v) => onChange({ ...rule, value: v })} ariaLabel="Value" />;
  const numeric = rule.field === 'score' || rule.field === 'daysSinceUpdate';
  return <input className={input} disabled={disabled} type={numeric ? 'number' : 'text'} value={String(rule.value ?? '')} aria-label="Value"
    onChange={(e) => onChange({ ...rule, value: numeric ? Number(e.target.value) : e.target.value })} />;
}

/** AND/OR rule editor; nested groups are shown read-only beyond the first level to keep it simple. */
export function ConditionEditor({ group, onChange, disabled, fields = CONDITION_FIELDS }: { group: ConditionGroup; onChange: (g: ConditionGroup) => void; disabled?: boolean; fields?: readonly ConditionField[] }) {
  const set = (i: number, r: ConditionRule | ConditionGroup) => onChange({ ...group, rules: group.rules.map((x, j) => (j === i ? r : x)) });
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[12px] text-slate-600 dark:text-slate-400">
        Match
        <Select value={group.combinator} options={['and', 'or'] as const} labels={{ and: 'ALL rules (AND)', or: 'ANY rule (OR)' }} disabled={disabled} onChange={(c) => onChange({ ...group, combinator: c })} ariaLabel="Match all or any" />
      </div>
      {group.rules.map((rule, i) => 'combinator' in rule ? (
        <div key={i} className="rounded-lg border border-dashed border-slate-300 p-2 dark:border-[#334155]">
          <ConditionEditor group={rule} disabled={disabled} fields={fields} onChange={(g) => set(i, g)} />
        </div>
      ) : (
        <div key={i} className="space-y-1 rounded-lg bg-slate-50 p-2 dark:bg-[#0B1424]">
          <div className="flex gap-1">
            <Select value={rule.field} options={fields} labels={FIELD_LABELS} disabled={disabled} onChange={(field) => set(i, { ...rule, field, value: undefined })} ariaLabel="Field" />
            <button type="button" disabled={disabled} onClick={() => onChange({ ...group, rules: group.rules.filter((_, j) => j !== i) })} className="p-1 text-slate-400 hover:text-red-500" aria-label="Remove rule"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
          <Select value={rule.operator} options={CONDITION_OPERATORS} labels={OP_LABELS} disabled={disabled} onChange={(operator) => set(i, { ...rule, operator })} ariaLabel="Operator" />
          <RuleValue rule={rule} disabled={disabled} onChange={(r) => set(i, r)} />
        </div>
      ))}
      <button type="button" disabled={disabled || group.rules.length >= 20} onClick={() => onChange({ ...group, rules: [...group.rules, { field: 'status', operator: 'eq', value: 'NEW' }] })}
        className="inline-flex items-center gap-1 text-[12px] font-medium text-indigo-600 hover:underline disabled:opacity-50 dark:text-indigo-400">
        <Plus className="h-3.5 w-3.5" /> Add rule
      </button>
    </div>
  );
}

export function NodeInspector({ node, readOnly, members, webhooks, sequences = [], onChange, onDelete, onClose }: Props) {
  const c = node.config as Record<string, unknown>;
  const set = (patch: Record<string, unknown>) => onChange({ ...c, ...patch } as AutomationNode['config']);
  const text = (key: string, title: string, opts: { area?: boolean; vars?: boolean; hint?: string } = {}) => (
    <Field title={title} hint={opts.hint}>
      {opts.area
        ? <textarea className={`${input} min-h-[110px] font-mono text-[12px]`} disabled={readOnly} value={String(c[key] ?? '')} onChange={(e) => set({ [key]: e.target.value })} />
        : <input className={input} disabled={readOnly} value={String(c[key] ?? '')} onChange={(e) => set({ [key]: e.target.value })} />}
      {opts.vars && <VariablePicker disabled={readOnly} onPick={(v) => set({ [key]: `${String(c[key] ?? '')}${v}` })} />}
    </Field>
  );
  const kind = kindOf(node.type);

  return (
    <aside className="flex h-full w-[320px] shrink-0 flex-col border-l border-slate-200 dark:border-[#22304A]" aria-label="Step settings">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-[#22304A]">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{kind}</div>
          <h3 className="text-[14px] font-semibold text-slate-800 dark:text-slate-100">{labelOf(node.type)}</h3>
        </div>
        <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close settings"><X className="h-4 w-4" /></button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {kind === 'trigger' && node.type === 'lead.status_changed' && (
          <div className="grid grid-cols-2 gap-2">
            <Field title="From"><select className={input} disabled={readOnly} value={String(c.from ?? '')} onChange={(e) => set({ from: e.target.value || undefined })}><option value="">Any</option>{LEAD_STATUS_OPTIONS.map((s) => <option key={s}>{s}</option>)}</select></Field>
            <Field title="To"><select className={input} disabled={readOnly} value={String(c.to ?? '')} onChange={(e) => set({ to: e.target.value || undefined })}><option value="">Any</option>{LEAD_STATUS_OPTIONS.map((s) => <option key={s}>{s}</option>)}</select></Field>
          </div>
        )}
        {node.type === 'lead.score_changed' && (
          <Field title="Fire when the score reaches" hint="Leave empty to fire on every score change.">
            <input type="number" min={0} max={100} className={input} disabled={readOnly} value={c.threshold === undefined ? '' : String(c.threshold)} onChange={(e) => set({ threshold: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
        )}
        {node.type === 'schedule' && (() => {
          const s = (node.config as NodeConfig<'schedule'>).schedule;
          const setS = (patch: Partial<typeof s>) => set({ schedule: { ...s, ...patch } });
          return (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field title="Repeat"><Select value={s.frequency} options={['daily', 'weekly'] as const} disabled={readOnly} onChange={(frequency) => setS({ frequency, weekdays: frequency === 'weekly' && !s.weekdays.length ? [1] : s.weekdays })} /></Field>
                <Field title="Time"><input type="time" className={input} disabled={readOnly} value={s.time} onChange={(e) => setS({ time: e.target.value })} /></Field>
              </div>
              <Field title="Days" hint={s.frequency === 'daily' ? 'No days selected = every day.' : undefined}>
                <div className="flex gap-1">
                  {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                    <button key={i} type="button" disabled={readOnly} aria-pressed={s.weekdays.includes(i)} aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}
                      onClick={() => setS({ weekdays: s.weekdays.includes(i) ? s.weekdays.filter((x) => x !== i) : [...s.weekdays, i].sort() })}
                      className={`h-7 w-7 rounded-md text-[11px] font-semibold ${s.weekdays.includes(i) ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{d}</button>
                  ))}
                </div>
              </Field>
              <Field title="Timezone"><input className={input} disabled={readOnly} value={s.timezone} onChange={(e) => setS({ timezone: e.target.value })} /></Field>
              <p className="text-[11px] text-slate-500">Each run checks up to 500 leads (least recently updated first) against the filter below.</p>
            </>
          );
        })()}
        {kind === 'trigger' && (
          <Field title="Only for leads matching (optional)">
            <ConditionEditor group={(c.conditions as ConditionGroup) ?? { combinator: 'and', rules: [] }} disabled={readOnly} onChange={(conditions) => set({ conditions: conditions.rules.length ? conditions : undefined })} />
          </Field>
        )}

        {node.type === 'condition' && <ConditionEditor group={node.config} disabled={readOnly} onChange={(g) => onChange(g)} />}

        {node.type === 'delay' && (
          <div className="grid grid-cols-2 gap-2">
            <Field title="Wait"><input type="number" min={1} max={365} className={input} disabled={readOnly} value={String(c.amount)} onChange={(e) => set({ amount: Math.max(1, Number(e.target.value) || 1) })} /></Field>
            <Field title="Unit"><Select value={c.unit as 'days'} options={['minutes', 'hours', 'days'] as const} disabled={readOnly} onChange={(unit) => set({ unit })} /></Field>
          </div>
        )}

        {node.type === 'notify' && (<>
          <Field title="Notify"><Select value={c.recipient as 'owner'} options={['owner', 'user'] as const} labels={{ owner: 'Lead owner', user: 'A specific member' }} disabled={readOnly} onChange={(recipient) => set({ recipient })} /></Field>
          {c.recipient === 'user' && <MemberSelect value={c.userId as string} members={members} disabled={readOnly} onChange={(userId) => set({ userId })} />}
          {text('title', 'Title', { vars: true })}
          {text('message', 'Message (optional)', { vars: true })}
        </>)}

        {(node.type === 'send_email' || node.type === 'internal_email') && (<>
          <Field title="Send from" hint="Your connected mailbox in Integrations. No new connection is created.">
            <Select value={c.provider as 'gmail'} options={['gmail', 'outlook', 'microsoft365'] as const} labels={{ gmail: 'Gmail', outlook: 'Outlook', microsoft365: 'Microsoft 365' }} disabled={readOnly} onChange={(provider) => set({ provider })} />
          </Field>
          {node.type === 'internal_email' && (<>
            <Field title="To"><Select value={c.recipient as 'owner'} options={['owner', 'user'] as const} labels={{ owner: 'Lead owner', user: 'A specific member' }} disabled={readOnly} onChange={(recipient) => set({ recipient })} /></Field>
            {c.recipient === 'user' && <MemberSelect value={c.userId as string} members={members} disabled={readOnly} onChange={(userId) => set({ userId })} />}
          </>)}
          {text('subject', 'Subject', { vars: true })}
          {text('body', 'Body', { area: true, vars: true })}
          <Fallbacks value={c.fallbacks as Record<string, string>} disabled={readOnly} onChange={(fallbacks) => set({ fallbacks })} />
          {node.type === 'send_email' && <p className="text-[11px] text-slate-500">Leads without an email address, or on the do-not-contact list, are skipped.</p>}
        </>)}

        {node.type === 'create_task' && (<>
          {text('title', 'Task title', { vars: true })}
          <div className="grid grid-cols-2 gap-2">
            <Field title="Due in (days)"><input type="number" min={0} max={365} className={input} disabled={readOnly} value={String(c.dueInDays)} onChange={(e) => set({ dueInDays: Math.max(0, Number(e.target.value) || 0) })} /></Field>
            <Field title="Assign to"><Select value={c.assignee as 'owner'} options={['owner', 'user'] as const} labels={{ owner: 'Lead owner', user: 'Member' }} disabled={readOnly} onChange={(assignee) => set({ assignee })} /></Field>
          </div>
          {c.assignee === 'user' && <MemberSelect value={c.userId as string} members={members} disabled={readOnly} onChange={(userId) => set({ userId })} />}
        </>)}

        {node.type === 'assign_lead' && (<>
          <Field title="Assignment"><Select value={c.mode as 'round_robin'} options={['round_robin', 'user'] as const} labels={{ round_robin: 'Round-robin across sales reps and admins', user: 'A specific member' }} disabled={readOnly} onChange={(mode) => set({ mode })} /></Field>
          {c.mode === 'user' && <MemberSelect value={c.userId as string} members={members} disabled={readOnly} onChange={(userId) => set({ userId })} />}
        </>)}

        {node.type === 'change_status' && (
          <Field title="New status" hint="Converted is set only by Create deal.">
            <Select value={c.status as 'NEW'} options={LEAD_STATUS_OPTIONS.filter((s) => s !== 'CONVERTED')} disabled={readOnly} onChange={(status) => set({ status })} />
          </Field>
        )}

        {node.type === 'update_lead' && (() => {
          const f = (c.fields as Record<string, unknown>) ?? {};
          const setF = (k: string, v: unknown) => set({ fields: { ...f, [k]: v === '' ? undefined : v } });
          return (<>
            {(['jobTitle', 'companyName', 'phone'] as const).map((k) => (
              <Field key={k} title={{ jobTitle: 'Job title', companyName: 'Company', phone: 'Phone' }[k]}>
                <input className={input} disabled={readOnly} value={String(f[k] ?? '')} placeholder="Leave empty to keep" onChange={(e) => setF(k, e.target.value)} />
              </Field>
            ))}
            <Field title="Next follow-up in (days)"><input type="number" min={0} max={365} className={input} disabled={readOnly} value={f.followUpInDays === undefined ? '' : String(f.followUpInDays)} onChange={(e) => setF('followUpInDays', e.target.value === '' ? '' : Number(e.target.value))} /></Field>
          </>);
        })()}

        {node.type === 'score_lead' && (() => {
          const cfg = node.config as NodeConfig<'score_lead'>;
          return (<>
            <Field title="Base score"><input type="number" min={0} max={100} className={input} disabled={readOnly} value={String(cfg.base)} onChange={(e) => set({ base: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /></Field>
            {cfg.rules.map((r, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-2 dark:border-[#334155]">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] text-slate-500">Points</span>
                  <input type="number" min={-100} max={100} className={`${input} w-20`} disabled={readOnly} value={String(r.points)} onChange={(e) => set({ rules: cfg.rules.map((x, j) => j === i ? { ...x, points: Number(e.target.value) || 0 } : x) })} />
                  <button type="button" disabled={readOnly} className="ml-auto p-1 text-slate-400 hover:text-red-500" aria-label="Remove scoring rule" onClick={() => set({ rules: cfg.rules.filter((_, j) => j !== i) })}><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
                <ConditionEditor group={r.conditions} disabled={readOnly} onChange={(g) => set({ rules: cfg.rules.map((x, j) => j === i ? { ...x, conditions: g } : x) })} />
              </div>
            ))}
            <button type="button" disabled={readOnly} onClick={() => set({ rules: [...cfg.rules, { conditions: { combinator: 'and', rules: [{ field: 'source', operator: 'eq', value: 'EVENT' }] }, points: 10 }] })}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"><Plus className="h-3.5 w-3.5" /> Add scoring rule</button>
            <p className="text-[11px] text-slate-500">Final score = base + points of every matching rule, kept between 0 and 100.</p>
          </>);
        })()}

        {node.type === 'create_deal' && (<>
          {text('dealName', 'Deal name', { vars: true })}
          <Field title="Amount"><input type="number" min={0} className={input} disabled={readOnly} value={String(c.amount)} onChange={(e) => set({ amount: Math.max(0, Number(e.target.value) || 0) })} /></Field>
          <Fallbacks value={c.fallbacks as Record<string, string>} disabled={readOnly} onChange={(fallbacks) => set({ fallbacks })} />
        </>)}

        {node.type === 'webhook' && (
          <Field title="Endpoint" hint="Manage endpoints in Integrations → Webhooks. Deliveries are signed.">
            <select className={input} disabled={readOnly} value={String(c.endpointId ?? '')} onChange={(e) => set({ endpointId: e.target.value })}>
              <option value="">Choose an endpoint…</option>
              {webhooks.map((w) => <option key={w.id} value={w.id} disabled={!w.isActive}>{w.name}{w.isActive ? '' : ' (off)'}</option>)}
            </select>
          </Field>
        )}

        {(node.type === 'sequence.replied' || node.type === 'sequence.completed' || node.type === 'sequence.meeting_booked') && (
          <Field title="Sequence" hint="Only leads count (contacts have no CRM lead). Emitted by the sequence scheduler.">
            <select className={input} disabled={readOnly} value={String(c.sequenceId ?? '')} onChange={(e) => set({ sequenceId: e.target.value || undefined })}>
              <option value="">Any sequence</option>
              {sequences.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        )}

        {(node.type === 'enroll_sequence' || node.type === 'remove_from_sequence') && (
          <Field title="Sequence" hint={node.type === 'enroll_sequence' ? 'Only active conditional sequences accept new recipients. Leads without an email are skipped.' : 'Stops the lead if they are active in this sequence.'}>
            <select className={input} disabled={readOnly} value={String(c.sequenceId ?? '')} onChange={(e) => set({ sequenceId: e.target.value })}>
              <option value="">Choose a sequence…</option>
              {sequences.map((s) => <option key={s.id} value={s.id}>{s.name}{s.status === 'active' ? '' : ` (${s.status})`}</option>)}
            </select>
          </Field>
        )}

        {node.type === 'stop' && <p className="text-[13px] text-slate-500">The workflow ends here for this lead.</p>}

        {(SENSITIVE_ACTIONS as readonly string[]).includes(node.type) && (
          <label className="flex items-start gap-2 rounded-lg bg-violet-50 p-2.5 text-[12px] text-violet-800 dark:bg-violet-500/10 dark:text-violet-200">
            <input type="checkbox" className="mt-0.5" disabled={readOnly} checked={Boolean(c.requireApproval)} onChange={(e) => set({ requireApproval: e.target.checked })} />
            <span><b>Require approval</b> — an administrator must approve this step in Executions before it runs.</span>
          </label>
        )}
      </div>

      {!readOnly && (
        <div className="border-t border-slate-200 p-3 dark:border-[#22304A]">
          <button type="button" onClick={onDelete} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-[13px] font-medium text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10">
            <Trash2 className="h-3.5 w-3.5" /> Delete step
          </button>
        </div>
      )}
    </aside>
  );
}
