'use client';

import { LogIn, Map as MapIcon } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

const buttonClass =
  'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#0c1322]';

/**
 * Asks a signed-out visitor to sign in before the Floor Plan tab opens. Only "Sign In" leaves the page;
 * "Maybe Later", the close icon, Escape and a click outside all dismiss it. It carries no floor-plan data.
 */
export function FloorPlanSignInDialog({
  open,
  onDismiss,
  onSignIn,
  restoreFocus,
}: {
  open: boolean;
  onDismiss: () => void;
  onSignIn: () => void;
  /** Puts focus back on the Floor Plan tab: the dialog has no Radix trigger of its own to return to. */
  restoreFocus: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onDismiss())}>
      <DialogContent
        onCloseAutoFocus={restoreFocus}
        // The shared close icon turns white on hover, which disappears on this dialog's light surface.
        className="max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] overflow-y-auto border-slate-200/60 bg-white p-6 text-center shadow-2xl dark:border-white/[0.08] dark:bg-[#0c1322] sm:max-w-[420px] sm:p-8 [&>button:last-child]:hover:bg-slate-100 [&>button:last-child]:hover:text-slate-900 dark:[&>button:last-child]:hover:bg-white/10 dark:[&>button:last-child]:hover:text-white"
      >
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300">
          <MapIcon className="size-7" aria-hidden="true" />
        </div>
        <DialogTitle className="mt-5 text-xl font-black tracking-tight text-slate-900 dark:text-white">Sign in to view the floor plan</DialogTitle>
        <DialogDescription className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
          Please sign in to explore the event floor plan and discover exhibitor booth locations.
        </DialogDescription>
        {/* Sign In comes first in the document, so it is first on a phone and first to take focus. */}
        <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
          <button type="button" onClick={onSignIn} className={`${buttonClass} bg-indigo-600 text-white hover:bg-indigo-500`}>
            <LogIn className="size-4" aria-hidden="true" />
            Sign In
          </button>
          <DialogClose
            className={`${buttonClass} border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-white/[0.1] dark:text-slate-200 dark:hover:bg-white/[0.06]`}
          >
            Maybe Later
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
