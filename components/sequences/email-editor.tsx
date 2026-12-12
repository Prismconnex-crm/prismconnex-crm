'use client';

import { useRef } from 'react';
import { Bold, Italic, Link2, List } from 'lucide-react';
import { SEQUENCE_PERSONALIZATION_VARIABLES } from '@/lib/automation/personalize';
import { unknownVariables } from '@/lib/sequences/graph';
import { VariablePicker } from '@/components/automation/node-inspector';
import { Field, input } from '@/components/automation/ui';

type Props = {
  subject: string; body: string; disabled: boolean;
  onChange: (patch: { subject?: string; body?: string }) => void;
  label?: string;
};

const tool = 'rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-100';

/**
 * Subject + body with a small, safe markup set (**bold**, *italic*, [text](https://…),
 * "- " bullets). The server escapes everything else before building the HTML part,
 * so nothing typed here can inject markup into the email.
 */
export function EmailEditor({ subject, body, disabled, onChange, label }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const lastFocus = useRef<'subject' | 'body'>('body');

  function wrap(before: string, after: string, placeholder: string) {
    const el = area.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const picked = body.slice(a, b) || placeholder;
    const next = `${body.slice(0, a)}${before}${picked}${after}${body.slice(b)}`;
    onChange({ body: next });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + before.length, a + before.length + picked.length); });
  }
  function bullets() {
    const el = area.current;
    if (!el) return;
    const start = body.lastIndexOf('\n', el.selectionStart - 1) + 1;
    onChange({ body: `${body.slice(0, start)}- ${body.slice(start)}` });
  }
  function insertVariable(token: string) {
    if (lastFocus.current === 'subject') {
      const el = subjectRef.current;
      const at = el?.selectionStart ?? subject.length;
      onChange({ subject: `${subject.slice(0, at)}${token}${subject.slice(at)}` });
      return;
    }
    const el = area.current;
    const at = el?.selectionStart ?? body.length;
    onChange({ body: `${body.slice(0, at)}${token}${body.slice(at)}` });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  }

  const unknown = unknownVariables(`${subject} ${body}`);
  return (
    <div className="space-y-2">
      {label && <p className="text-[12px] font-semibold text-slate-700 dark:text-slate-200">{label}</p>}
      <Field title="Subject">
        <input ref={subjectRef} className={input} disabled={disabled} value={subject} maxLength={200}
          onFocus={() => { lastFocus.current = 'subject'; }}
          onChange={(e) => onChange({ subject: e.target.value.replace(/[\r\n]/g, ' ') })} />
      </Field>
      <div>
        <span className="mb-1 block text-[12px] font-medium text-slate-600 dark:text-slate-400">Message</span>
        <div className="rounded-lg border border-slate-200 focus-within:border-indigo-500 dark:border-[#334155]">
          <div className="flex items-center gap-0.5 border-b border-slate-200 px-1.5 py-1 dark:border-[#334155]" role="toolbar" aria-label="Formatting">
            <button type="button" className={tool} disabled={disabled} onClick={() => wrap('**', '**', 'bold text')} aria-label="Bold" title="Bold"><Bold className="h-3.5 w-3.5" /></button>
            <button type="button" className={tool} disabled={disabled} onClick={() => wrap('*', '*', 'italic text')} aria-label="Italic" title="Italic"><Italic className="h-3.5 w-3.5" /></button>
            <button type="button" className={tool} disabled={disabled} onClick={() => wrap('[', '](https://)', 'link text')} aria-label="Link" title="Link (https only)"><Link2 className="h-3.5 w-3.5" /></button>
            <button type="button" className={tool} disabled={disabled} onClick={bullets} aria-label="Bulleted line" title="Bulleted line"><List className="h-3.5 w-3.5" /></button>
          </div>
          <textarea ref={area} className="block min-h-[170px] w-full resize-y bg-transparent px-2.5 py-2 text-[13px] text-slate-800 outline-none disabled:opacity-60 dark:text-slate-100"
            disabled={disabled} value={body} maxLength={10000} aria-label="Message"
            onFocus={() => { lastFocus.current = 'body'; }} onChange={(e) => onChange({ body: e.target.value })} />
        </div>
        <VariablePicker disabled={disabled} variables={SEQUENCE_PERSONALIZATION_VARIABLES} onPick={insertVariable} />
        {unknown.length > 0 && <p className="mt-1 text-[12px] text-red-600 dark:text-red-400">Unknown variable {unknown.map((v) => `{{${v}}}`).join(', ')}. No recipient can fill it.</p>}
      </div>
    </div>
  );
}
