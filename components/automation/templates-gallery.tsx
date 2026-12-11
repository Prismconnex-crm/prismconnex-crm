'use client';

import { Bell, Clock3, Handshake, Lock, Mail, Sparkles, Target, UserPlus, Users } from 'lucide-react';
import { TEMPLATES, type Template } from '@/lib/automation/canvas';
import { button, card } from './ui';

const ICONS: Record<string, typeof Bell> = {
  'new-lead-alert': Bell, 'lead-scoring': Target, 'auto-assignment': Users, 'event-outreach': Sparkles,
  'meeting-follow-up': Handshake, 'inactive-reengagement': Clock3, 'reply-notification': Mail, 'post-event': UserPlus, 'deal-creation': Handshake,
};

/** Templates open in the builder as an unsaved draft so they can be customised before activation. */
export function TemplatesGallery({ onUse, canManage }: { onUse: (template: Template) => void; canManage: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {TEMPLATES.map((t) => {
        const Icon = ICONS[t.id] ?? Sparkles;
        return (
          <article key={t.id} className={`${card} flex flex-col p-4 ${t.available ? '' : 'opacity-70'}`}>
            <div className="flex items-start gap-3">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${t.available ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300' : 'bg-slate-100 text-slate-400 dark:bg-slate-800'}`}>
                <Icon className="h-4.5 w-4.5" aria-hidden />
              </span>
              <div>
                <h3 className="text-[14px] font-semibold text-slate-800 dark:text-slate-100">{t.name}</h3>
                <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">{t.description}</p>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between">
              {t.available
                ? <span className="text-[11px] text-slate-500">{t.build().graph.nodes.length} steps</span>
                : <span className="inline-flex items-center gap-1 text-[11px] text-slate-500"><Lock className="h-3 w-3" /> Available in a later update</span>}
              <button type="button" className={button} disabled={!t.available || !canManage} onClick={() => onUse(t)}
                title={!canManage ? 'Only administrators can create automations' : undefined}>
                Customize
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
