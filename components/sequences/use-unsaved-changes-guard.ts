'use client';

import { useEffect } from 'react';

/**
 * While `dirty`, asks before the user loses unsaved sequence edits:
 * a reload or tab close (beforeunload) and in-app links such as the sidebar,
 * which navigate client-side and never fire beforeunload.
 */
export function useUnsavedChangesGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    const onLinkClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (!window.confirm('Leave without saving? Your changes to this sequence will be lost.')) {
        // Capture phase on document runs before React's root listener, so Next's <Link> never sees the click.
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onLinkClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onLinkClick, true);
    };
  }, [dirty]);
}
