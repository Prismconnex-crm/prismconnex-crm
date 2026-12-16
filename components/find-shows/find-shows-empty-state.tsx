import { SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function FindShowsEmptyState({
  onClear,
  searchQuery = '',
}: {
  onClear: () => void;
  /** When set, the empty state reports a failed search rather than filters. */
  searchQuery?: string;
}) {
  const trimmedQuery = searchQuery.trim();

  return (
    <div className="glass-card flex min-h-[340px] flex-col items-center justify-center rounded-[28px] border border-dashed border-slate-300/80 px-6 text-center dark:border-white/[0.12]">
      <div className="flex size-16 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-500 dark:bg-indigo-400/10 dark:text-indigo-300">
        <SearchX className="size-7" />
      </div>
      <h3 className="mt-6 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
        No matching events found
      </h3>
      <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {trimmedQuery ? (
          <>
            No event matches{' '}
            <span className="font-semibold text-slate-900 dark:text-white">
              &ldquo;{trimmedQuery}&rdquo;
            </span>
            {' '}together with the selected filters. Try another event name, location or category, or
            remove a filter above.
          </>
        ) : (
          <>
            No event matches every selected filter. Remove a filter above, or choose another
            month, location or category.
          </>
        )}
      </p>
      <Button className="mt-6 rounded-full px-6" onClick={onClear}>
        {trimmedQuery ? 'Clear Search & Filters' : 'Clear Filters'}
      </Button>
    </div>
  );
}
