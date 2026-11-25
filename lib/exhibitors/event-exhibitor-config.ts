/**
 * Per-event behaviour of the CRM Exhibitors tab (components/events/exhibitors-panel.tsx).
 *
 * Every event — the ones imported today and any imported later — renders the same card grid
 * (components/events/exhibitor-card-grid.tsx) with DEFAULT_EXHIBITOR_TAB_CONFIG. The table below holds only
 * the few behaviours that genuinely differ for one event, as data rather than branches in the UI; an event
 * absent from it needs no entry to get the full design.
 *
 * Nothing here changes how a card looks. Website, stand, country, logo and links always come from the
 * event's own EventExhibitor rows, and every count except `expectedCount` is computed from those rows.
 */

export type ExhibitorCardClick =
  /** Open the exhibitor details drawer on the tab itself. */
  | 'details-drawer'
  /** Open the exhibitor's Companies-page profile (exhibitors that were also imported as companies). */
  | 'company-profile';

export type ExhibitorTabConfig = {
  cardClick: ExhibitorCardClick;
  /** "View detail" opens the page inside Prismconnex (sandboxed frame) instead of a new tab. */
  inAppViewer: boolean;
  /** The show's own published exhibitor total, shown as "Expected"; null hides the chip. */
  expectedCount: number | null;
};

export const DEFAULT_EXHIBITOR_TAB_CONFIG: ExhibitorTabConfig = {
  cardClick: 'details-drawer',
  inAppViewer: false,
  expectedCount: null,
};

/** Overrides by event slug. Keys must be exact catalog slugs; another edition of a show gets the defaults. */
const EXHIBITOR_TAB_OVERRIDES: Record<string, Partial<ExhibitorTabConfig>> = {
  // BETT's exhibitors were also imported as companies (scripts/import-bett-exhibitors-to-companies.mjs), so
  // a card opens that richer profile. 316 is the total BETT publishes for this edition.
  'bett-show-london-2027-01-20': { cardClick: 'company-profile', expectedCount: 316 },
  // AAPEX profiles live on Map Your Show; they open inside Prismconnex (see lib/exhibitors/website-viewer.ts).
  'aapex-las-vegas-nv-2026-11-03': { inAppViewer: true },
};

export function exhibitorTabConfig(eventSlug: string): ExhibitorTabConfig {
  return { ...DEFAULT_EXHIBITOR_TAB_CONFIG, ...EXHIBITOR_TAB_OVERRIDES[eventSlug] };
}

/** Slugs whose tab uses the in-app viewer — also the server-side allow-list for /api/exhibitors/frame. */
export function inAppViewerEventSlugs(): string[] {
  return Object.keys(EXHIBITOR_TAB_OVERRIDES).filter((slug) => exhibitorTabConfig(slug).inAppViewer);
}
