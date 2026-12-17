import { exhibitorTabConfig } from './event-exhibitor-config';

/**
 * How an event's CRM Exhibitors tab behaves (components/events/exhibitors-panel.tsx). Every event renders the
 * same card grid over its own EventExhibitor rows; only these behaviours vary, and they come from the shared
 * config in lib/exhibitors/event-exhibitor-config.ts:
 *
 *  - grid `bett`: a card opens the exhibitor's Companies-page profile (cardClick 'company-profile') — the default;
 *  - grid `event`: a card opens the tab's details drawer (cardClick 'details-drawer'), for an event that opts in;
 *  - inAppViewer: the exhibitor's page opens inside Prismconnex instead of a new tab;
 *  - expected: the show's published exhibitor total, or null.
 */
export type ExhibitorTabLayout = { grid: 'bett' | 'event'; inAppViewer: boolean; expected: number | null };

export function exhibitorTabLayout(event: { slug: string }): ExhibitorTabLayout {
  const config = exhibitorTabConfig(event.slug);
  return {
    grid: config.cardClick === 'company-profile' ? 'bett' : 'event',
    inAppViewer: config.inAppViewer,
    expected: config.expectedCount,
  };
}
