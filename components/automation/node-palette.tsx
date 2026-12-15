'use client';

import { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { KIND_STYLES, PALETTE, kindOf, type NodeKind, type PaletteEntry } from '@/lib/automation/canvas';
import { input } from './ui';

export const DND_TYPE = 'application/x-prismconnex-node';

/** Drag a step onto the canvas, or press its + button (keyboard and touch friendly). */
type Props = {
  onAdd: (type: string) => void; hasTrigger: boolean; disabled?: boolean;
  /** Another catalogue's steps (sequences); defaults to Automation's. */
  entries?: PaletteEntry[]; groups?: readonly string[]; startGroup?: string; kindFor?: (type: string) => NodeKind;
  /** Full-width, height-capped strip above the canvas on small screens. */
  responsive?: boolean;
};
export function NodePalette({ onAdd, hasTrigger, disabled, entries: catalogue = PALETTE, groups: groupNames = ['Triggers', 'Logic', 'Actions'], startGroup = 'Triggers', kindFor = kindOf, responsive = false }: Props) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const entries = catalogue.filter((e) => !q || `${e.label} ${e.description}`.toLowerCase().includes(q));
    return groupNames.map((g) => ({ group: g, entries: entries.filter((e) => e.group === g) }));
  }, [query, catalogue, groupNames]);

  return (
    <aside className={`flex shrink-0 flex-col border-slate-200 dark:border-[#22304A] ${responsive ? 'max-h-56 w-full border-b md:h-full md:max-h-none md:w-[240px] md:border-b-0 md:border-r' : 'h-full w-[240px] border-r'}`} aria-label="Workflow steps">
      <div className="border-b border-slate-200 p-3 dark:border-[#22304A]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" aria-hidden />
          <input className={`${input} pl-8`} placeholder="Search steps" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search steps" />
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {groups.map(({ group, entries }) => entries.length > 0 && (
          <section key={group}>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{group}</h3>
            <ul className="space-y-1">
              {entries.map((entry) => {
                const blocked = disabled || Boolean(entry.disabled) || (entry.group === startGroup && hasTrigger);
                const reason = entry.disabled ?? (entry.group === startGroup && hasTrigger ? 'A workflow has one start step. Delete the current one to change it.' : undefined);
                return (
                  <li key={entry.type}>
                    <div
                      draggable={!blocked}
                      onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, entry.type); e.dataTransfer.effectAllowed = 'move'; }}
                      title={reason ?? entry.description}
                      className={`group flex items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 ${blocked ? 'cursor-not-allowed opacity-45' : 'cursor-grab hover:border-slate-200 hover:bg-slate-50 dark:hover:border-[#334155] dark:hover:bg-slate-800/60'}`}
                    >
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KIND_STYLES[kindFor(entry.type)].dot }} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-slate-700 dark:text-slate-200">{entry.label}</div>
                        <div className="truncate text-[11px] text-slate-500">{entry.disabled ? 'Coming in a later update' : entry.description}</div>
                      </div>
                      <button
                        type="button" disabled={blocked} onClick={() => onAdd(entry.type)}
                        className="rounded p-1 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 disabled:pointer-events-none dark:hover:bg-indigo-500/10"
                        aria-label={`Add ${entry.label}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
