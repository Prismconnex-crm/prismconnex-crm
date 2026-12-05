export type Exhibitor = {
  /** Unique ID derived from name + event slug */
  id: string;
  /** Display name of the exhibitor company */
  name: string;
  /** URL to company logo (nullable — UI uses fallback) */
  logoUrl: string | null;
  /** Booth / stand number at the event */
  stand: string | null;
  /** Exhibitor's own website URL */
  website: string | null;
  /** Short description or tagline */
  description: string | null;
  /** Link to the exhibitor's profile on the event website */
  profileUrl: string | null;
  /** The event's exhibitor-directory root — last-resort link fallback */
  directoryUrl?: string | null;
  /** Country of the exhibitor (if available) */
  country: string | null;
  /** Public phone number, when the source lists one */
  phone?: string | null;
  /** Company LinkedIn page, when the source lists one */
  companyLinkedInUrl?: string | null;
  /** Stand/booth categories or sectors from the source listing */
  categories?: string[];

  // ── Personal contact fields ────────────────────────────────────────────────
  // Exhibitor directories rarely publish named contacts. These stay null unless
  // a source legitimately provides them — never inferred or invented.
  firstName?: string | null;
  lastName?: string | null;
  designation?: string | null;
  /** Masked until the workspace reveals it — see models/contact-reveal.ts. */
  email?: import('@/models/contact-reveal').ProtectedEmail | null;
  personLinkedInUrl?: string | null;
};

export type ExhibitorCacheEntry = {
  /** Event slug this data belongs to */
  eventSlug: string;
  /** ISO timestamp of when the data was fetched */
  lastFetched: string;
  /** Data source indicator */
  source: 'scraped' | 'manual';
  /** The actual exhibitor records */
  exhibitors: Exhibitor[];
};

export type ExhibitorCacheStore = Record<string, ExhibitorCacheEntry>;
