'use client';

import { X } from 'lucide-react';
import type { ActiveFilter } from '@/lib/find-shows/filter-state';
import type { FindShowFilters } from '@/types/find-shows';

/** The filters in effect above the results, each removable on its own, on desktop and mobile alike. */
export function ActiveFilterChips({
  active,
  onChange,
  onClearAll,
}: {
  active: ActiveFilter[];
  onChange: (filters: FindShowFilters) => void;
  onClearAll: () => void;
}) {
  if (!active.length) return null;

  return (
    <div role="group" aria-label="Active filters" className="mb-6 flex flex-wrap items-center gap-2">
      {active.map((filter) => (
        <button
          key={filter.id}
          type="button"
          onClick={() => onChange(filter.cleared)}
          aria-label={`Remove filter ${filter.label}`}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-[13px] font-semibold text-indigo-700 transition-colors hover:border-indigo-500/70 hover:bg-indigo-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 dark:border-indigo-400/40 dark:bg-indigo-400/10 dark:text-indigo-200 dark:hover:border-indigo-400/70"
        >
          <span className="truncate">{filter.label}</span>
          <X aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="rounded-full px-2 py-1.5 text-[13px] font-semibold text-slate-500 underline-offset-4 transition-colors hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 dark:text-slate-400 dark:hover:text-white"
      >
        Clear all
      </button>
    </div>
  );
}
