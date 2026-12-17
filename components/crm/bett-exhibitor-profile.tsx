"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ExternalLink,
  Globe,
  Info,
  Loader2,
  Mail,
  MapPin,
  MapPinned,
  Phone,
  Sparkles,
  User,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { CompanyContactView } from "@/lib/companies/company-contacts";
import { RevealableEmail } from "@/components/contact-reveal/revealable-email";
import { COMPANY_PEOPLE_PREVIEW, companyPeopleHref } from "@/lib/people/company-people-link";
import type { ProtectedEmail } from "@/models/contact-reveal";
import { CompanyPeopleTable } from "@/components/crm/company-people-table";
import { ProspeoImportPanel } from "@/components/crm/prospeo-import-panel";
import { ExhibitorOtherLocations } from "@/components/crm/exhibitor-other-locations";
import {
  brandFromDomain,
  httpsUrl,
  formatHeadcount,
  prettyDomain,
  readEvidence,
  sourceLabel,
} from "@/lib/exhibitors/profile-display";

/**
 * Company profile for a BETT exhibitor.
 *
 * Reached by clicking a card on the BETT Exhibitors tab, which routes to
 * /app/companies?source=bett&exhibitorId=<id>. The record is the show
 * directory's own data (named contact, job title, LinkedIn, stand, phone),
 * joined to the DiscoveryCompany row for the same organisation where one
 * exists — that match supplies founded and employee range, which the directory
 * never published.
 *
 * Summary cards are deliberately Founded / Employee Range / HQ. Engagement
 * Score, Revenue Range and Domain are absent: the first two are scores this
 * dataset has no basis for on an exhibitor, and the domain is already a live
 * link in the header, so a card repeating it is wasted space.
 *
 * Nothing here is inferred. A field the source did not publish renders as
 * "Not available" and its action, if any, is disabled rather than linking
 * somewhere misleading.
 */

const EVENT_LABEL = "BETT 2027";
const EVENT_LOCATION = "London, United Kingdom";
const EVENT_DATES = "20 - 22 Jan 2027";

/** LinkedIn brand colour, used only for the company mark. */
const LINKEDIN_BLUE = "#0A66C2";

/** The show's own directory — the source these exhibitor records came from. */
const BETT_DIRECTORY_DOMAIN = "bettshow.com";

/** Back to the event's exhibitor grid, on the first page. */
const EXHIBITORS_LIST_HREF =
  "/app/events/bett-show-london-2027-01-20?tab=Exhibitors&page=1&pageSize=24";

type ExhibitorProfile = {
  id: string;
  eventSlug: string;
  name: string;
  logoUrl: string | null;
  stand: string | null;
  website: string | null;
  country: string | null;
  phone: string | null;
  email: ProtectedEmail | null;
  firstName: string | null;
  lastName: string | null;
  designation: string | null;
  personLinkedInUrl: string | null;
  companyLinkedInUrl: string | null;
  profileUrl: string | null;
  directoryUrl: string | null;
  description: string | null;
  descriptionSource: string | null;
  industry: string | null;
  industryEvidence: string[];
  industrySource: string | null;
  /** Read from the company's own website; preferred over the matched company row. */
  founded: string | null;
  employeeRange: string | null;
  /** Exact headcount when a source stated one number; shown instead of the range. */
  employeeCount?: number | null;
  /** The sentences (or schema.org fields) behind the two values above. */
  firmographicsEvidence: string[];
  /** "jsonld:<url>" or "text:<url>" — how strong the evidence was, and from where. */
  firmographicsSource: string | null;
};

type CompanyMatch = {
  id: string;
  name: string;
  founded: string | null;
  employeeRange: string | null;
  headquarters: string | null;
  region: string | null;
  category: string | null;
  description: string | null;
  domain: string | null;
  tags: string | null;
};

/** The show the record belongs to, from the Find Shows catalog (/api/exhibitors/[id]). */
type EventSummary = {
  slug: string;
  label: string | null;
  location: string | null;
  dates: string | null;
  directoryDomain: string | null;
  exhibitorsHref: string;
};

type ProfileResponse = {
  event?: EventSummary;
  exhibitor: ExhibitorProfile;
  /** Imported contact list (People table); null keeps the directory contact card. */
  contacts?: CompanyContactView[] | null;
  /** Show the LinkedIn + paper-plane pair on every row, inert where no URL exists. */
  contactIconsAlways?: boolean;
  companyIconAlways?: boolean;
  /** Prospeo pilot: show the fetch/review/import panel on the People tab. */
  prospeoEnabled?: boolean;
  company: CompanyMatch | null;
  matchedBy: "domain" | "name" | null;
};

const TABS = ["Overview", "People", "Events", "Deals", "Activity", "Other Location"] as const;
type Tab = (typeof TABS)[number];

/** ?tab= value for a tab: "Other Location" → "other-location". */
function tabParam(tab: Tab): string {
  return tab.toLowerCase().replace(/\s+/g, "-");
}

const NOT_AVAILABLE = "Not available";
/** descriptionSource value meaning the text is ours, not the company's. */
const AUTHORED = "authored";

/** Empty string and whitespace count as missing, not just null. */
function orNotAvailable(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : NOT_AVAILABLE;
}


function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * One compact stat in the header row. Auto-width rather than a grid column, so
 * three short facts read as one group instead of three stretched panels.
 * `title` carries provenance on hover where the value was derived rather than
 * imported; `action` sits after the value (the Employee Range card's View People).
 */
function SummaryCard({
  label,
  value,
  title,
  action,
}: {
  label: string;
  value: string;
  title?: string;
  action?: React.ReactNode;
}) {
  const missing = value === NOT_AVAILABLE;
  return (
    <div className="inline-flex max-w-full flex-col rounded-[10px] border border-slate-200 bg-white px-3.5 py-2 shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]">
      <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
        {label}
      </p>
      <div className="mt-0.5 flex min-h-7 items-center gap-2.5">
        <p
          className={cn(
            "max-w-[22rem] truncate text-[16px] font-bold",
            missing ? "text-slate-600 dark:text-slate-300" : "text-slate-950 dark:text-white"
          )}
          title={title ?? value}
        >
          {value}
        </p>
        {action}
      </div>
    </div>
  );
}

/**
 * Opens the People tab for this company. Same indigo/violet family as "View
 * Other Exhibitors", dressed up: gradient fill, inner highlight, soft glow, a
 * shimmer that sweeps across on hover. Every motion is dropped under
 * prefers-reduced-motion. A native button, so Enter and Space work for free.
 */
function ViewPeopleButton({ companyName, onClick }: { companyName: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`View people at ${companyName}`}
      className="group/vp relative inline-flex h-7 shrink-0 items-center gap-1 overflow-hidden rounded-full bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-600 px-2.5 text-[11px] font-semibold text-white shadow-md shadow-indigo-500/30 ring-1 ring-inset ring-white/20 transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:shadow-lg hover:shadow-violet-500/40 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100 dark:from-indigo-500 dark:via-violet-500 dark:to-indigo-500 dark:shadow-indigo-400/25 dark:focus-visible:ring-offset-[#111B2E]"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 -left-full w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/35 to-transparent transition-transform duration-700 ease-out group-hover/vp:translate-x-[350%] motion-reduce:hidden"
      />
      <Users aria-hidden="true" className="relative size-3.5" />
      <span className="relative">View People</span>
    </button>
  );
}

/** Placeholder rows while the People list loads, sized like the real ones. */
function PeopleSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading people" className="space-y-2">
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          className="flex items-center gap-3 rounded-[10px] border border-slate-200 p-3 dark:border-[#22304A]"
        >
          <div className="size-9 animate-pulse rounded-full bg-slate-200 motion-reduce:animate-none dark:bg-[#22304A]" />
          <div className="flex-1 space-y-1.5">
            <div className="h-3 w-40 animate-pulse rounded bg-slate-200 motion-reduce:animate-none dark:bg-[#22304A]" />
            <div className="h-2.5 w-28 animate-pulse rounded bg-slate-100 motion-reduce:animate-none dark:bg-[#1A2740]" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A LinkedIn mark that links out, or renders inert when there is no URL. */
function LinkedInAction({
  url,
  label,
  brand,
}: {
  url: string | null;
  label: string;
  brand?: boolean;
}) {
  const shared =
    "inline-flex size-8 items-center justify-center rounded-[8px] border transition-colors";

  if (!url) {
    return (
      <span
        aria-disabled="true"
        title={`${label} — ${NOT_AVAILABLE}`}
        className={cn(
          shared,
          "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-300 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-600"
        )}
      >
        <LinkedInGlyph />
      </span>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      className={cn(
        shared,
        "border-slate-200 bg-white hover:border-indigo-300 dark:border-[#22304A] dark:bg-[#0B1220]"
      )}
      style={brand ? { color: LINKEDIN_BLUE } : undefined}
    >
      <LinkedInGlyph />
    </a>
  );
}

/** Inline so no icon pack is needed; currentColor lets the brand colour apply. */
function LinkedInGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="currentColor">
      <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM2.4 9.5h5.16V21H2.4zM9.6 9.5h4.95v1.57h.07c.69-1.24 2.38-2.3 4.4-2.3 3.68 0 4.58 2.3 4.58 5.6V21h-5.16v-5.6c0-1.34-.03-3.07-1.95-3.07-1.96 0-2.26 1.46-2.26 2.97V21H9.6z" />
    </svg>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-[#22304A] dark:bg-[#111B2E]">
      <p className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">{title}</p>
      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>
    </div>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-slate-200 bg-white p-4 shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]">
      {children}
    </div>
  );
}

/** `title` carries provenance on hover, for fields that were derived rather than imported. */
function Field({ label, value, title }: { label: string; value: string; title?: string }) {
  const missing = value === NOT_AVAILABLE;
  return (
    <div title={title}>
      <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </p>
      <p
        className={cn(
          "mt-0.5 text-[12px] font-medium",
          missing ? "text-slate-400 dark:text-slate-500" : "text-slate-800 dark:text-slate-100"
        )}
      >
        {value}
      </p>
    </div>
  );
}

/**
 * A Field whose value opens a site in a new tab.
 *
 * The value shows the brand ("bettshow"), not the host, because the row is
 * naming a publication rather than quoting an address. Three things mark it as
 * a link before the click: it carries the same external-link icon used in the
 * header, it underlines on hover, and the tooltip spells out the full URL —
 * so hovering answers both "is this clickable?" and "where does it go?".
 * Falls back to a plain Field when there is no URL, rather than rendering a
 * dead link.
 */
function LinkField({
  label,
  value,
  href,
  hint,
}: {
  label: string;
  value: string;
  href: string | null;
  hint?: string;
}) {
  if (!href || value === NOT_AVAILABLE) {
    return <Field label={label} value={value} />;
  }

  return (
    <div>
      <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </p>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={hint ?? `Open ${href} in a new tab`}
        className="group mt-0.5 inline-flex max-w-full items-center gap-1 text-[12px] font-medium text-indigo-600 underline-offset-2 transition-colors hover:text-indigo-700 hover:underline focus-visible:underline focus-visible:outline-none dark:text-indigo-400 dark:hover:text-indigo-300"
      >
        <span className="truncate">{value}</span>
        <ExternalLink
          aria-hidden="true"
          className="size-3 shrink-0 opacity-70 transition-opacity group-hover:opacity-100"
        />
      </a>
    </div>
  );
}

export function BettExhibitorProfile({
  exhibitorId,
  onBack,
}: {
  exhibitorId: string;
  onBack: () => void;
}) {
  const [data, setData] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("Overview");
  const [logoFailed, setLogoFailed] = useState(false);
  /** True while an in-place refresh (after a Prospeo import) reloads the contacts. */
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();
  const tabsPanelRef = useRef<HTMLDivElement>(null);
  const peopleTabRef = useRef<HTMLButtonElement>(null);

  // `silent` refreshes the data in place (after a Prospeo import) instead of
  // swapping the page for the spinner, so the panel keeps its import summary.
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const response = await fetch(`/api/exhibitors/${encodeURIComponent(exhibitorId)}`);
      if (!response.ok) throw new Error(`Request failed (${response.status})`);
      setData((await response.json()) as ProfileResponse);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load exhibitor");
      setData(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [exhibitorId]);

  useEffect(() => {
    void load();
  }, [load]);

  // ?tab=people opens straight onto the People tab, so the URL the View People
  // button writes survives a refresh or a shared link.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab")?.toLowerCase();
    const match = TABS.find((tab) => tabParam(tab) === wanted);
    if (match) setActiveTab(match);
  }, [exhibitorId]);

  /**
   * Switches tab and mirrors it into ?tab= without a navigation: replaceState
   * keeps source/exhibitorId intact and does not re-run the Companies section's
   * URL reader (that listens for popstate only).
   */
  const selectTab = useCallback((tab: Tab) => {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    if (tab === "Overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tabParam(tab));
    window.history.replaceState(window.history.state, "", url);
  }, []);

  /** View People: open the tab, bring the panel into view, hand focus to the tab. */
  const openPeople = useCallback(() => {
    selectTab("People");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // After the tab content renders, so the scroll lands on the final layout.
    requestAnimationFrame(() => {
      tabsPanelRef.current?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
      peopleTabRef.current?.focus({ preventScroll: true });
    });
  }, [selectTab]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] font-semibold text-slate-500 dark:text-slate-400">
        <Loader2 className="size-4 animate-spin" />
        Loading exhibitor profile...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center gap-3 py-24 text-center">
        <p className="text-[13px] font-semibold text-rose-600 dark:text-rose-400">
          {error ?? "Exhibitor not found"}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-[8px] border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#22304A] dark:bg-[#111B2E] dark:text-slate-200"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={onBack}
            className="rounded-[8px] border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#22304A] dark:bg-[#111B2E] dark:text-slate-200"
          >
            Back to Companies
          </button>
        </div>
      </div>
    );
  }

  const { exhibitor, company } = data;
  // The record's own show. The BETT constants remain only as the fallback for a response without `event`.
  const eventLabel = data.event?.label ?? EVENT_LABEL;
  const eventPlace = data.event ? [data.event.location, data.event.dates].filter(Boolean) : [EVENT_LOCATION, EVENT_DATES];
  const directoryDomain = data.event ? data.event.directoryDomain : BETT_DIRECTORY_DOMAIN;
  const exhibitorsHref = data.event?.exhibitorsHref ?? EXHIBITORS_LIST_HREF;
  const domain = prettyDomain(exhibitor.website);
  const contactName = [exhibitor.firstName, exhibitor.lastName].filter(Boolean).join(" ");
  // The show's own country is the only location the directory publishes; the
  // matched company's headquarters is richer (city + country) when present.
  const hq = company?.headquarters?.trim() || exhibitor.country?.trim() || null;
  // The directory page this record was imported from — what "Official website"
  // links to. Falls back to the directory's own host when the row kept no URL.
  const directoryUrl = exhibitor.directoryUrl ?? httpsUrl(directoryDomain);

  // Founded and employee range, the company's own site first.
  //
  // Two sources can answer these: what the company publishes about itself
  // (read by scripts/enrich-exhibitor-firmographics.mjs, evidence stored with
  // the value) and what the discovery dataset holds. The company's own words
  // win — it is first-party and auditable — and the hover says which was used,
  // so a reader is never left guessing where a number came from.
  const founded = exhibitor.founded?.trim()
    ? { value: exhibitor.founded.trim(), own: true }
    : company?.founded?.trim()
      ? { value: company.founded.trim(), own: false }
      : null;
  // An exact headcount beats a bucket: "39 employees" rather than "21-50".
  const employeeRange = exhibitor.employeeCount != null && exhibitor.employeeCount > 0
    ? { value: formatHeadcount(exhibitor.employeeCount), own: true }
    : exhibitor.employeeRange?.trim()
    ? { value: exhibitor.employeeRange.trim(), own: true }
    : company?.employeeRange?.trim()
      ? { value: company.employeeRange.trim(), own: false }
      : null;

  /** On hover: who said it, and the words they said it in. */
  function firmographicTitle(field: { own: boolean } | null, kind: "founded" | "employees") {
    if (!field) return undefined;
    if (!field.own) {
      return company
        ? `From the matched company record "${company.name}" in the discovery dataset.`
        : undefined;
    }

    // Each evidence line carries its own origin, because the two fields can
    // come from different sources — a site that states its founding year and a
    // Wikidata claim for the headcount it never published.
    const { said, origin } = readEvidence(exhibitor.firmographicsEvidence, kind);
    const where = sourceLabel(origin ?? exhibitor.firmographicsSource);
    return said ? `Published by ${where} — "${said}"` : `Published by ${where}.`;
  }

  return (
    <div className="flex flex-1 flex-col space-y-2.5 overflow-y-auto pb-4 pr-1">
      {/* Header */}
      <div className="rounded-[10px] border border-slate-200 bg-white p-3.5 shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]">
        <button
          type="button"
          onClick={onBack}
          className="mb-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 transition-colors hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300"
        >
          <ArrowLeft className="size-3.5" />
          Back to Companies
        </button>

        <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-slate-200 bg-white shadow-sm dark:border-[#22304A] dark:bg-[#0B1220]">
              {exhibitor.logoUrl && !logoFailed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={exhibitor.logoUrl}
                  alt={`${exhibitor.name} logo`}
                  loading="lazy"
                  className="size-11 object-contain"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <span className="text-[14px] font-bold tracking-wide text-indigo-600 dark:text-indigo-300">
                  {initials(exhibitor.name)}
                </span>
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[18px] font-bold tracking-tight text-slate-900 dark:text-white">
                  {exhibitor.name}
                </h2>
                {/* The "BETT 2027 Exhibitor" pill was dropped: the trade show
                    presence banner above the tabs says the same thing with the
                    dates and stand attached, so the pill was redundant. */}
                {/* The stand badge was dropped from the header: the stand is
                    already a field on the Overview tab's exhibitor record and
                    on the Events tab, so repeating it beside the name added
                    nothing. */}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-slate-600 dark:text-slate-300">
                {exhibitor.website && domain ? (
                  <a
                    href={exhibitor.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                  >
                    <Globe className="size-3.5" />
                    {domain}
                    <ExternalLink className="size-3" />
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-500">
                    <Globe className="size-3.5" />
                    {NOT_AVAILABLE}
                  </span>
                )}

                {/* The company LinkedIn sits where the email used to, rather
                    than off on the right of the header. The address is still
                    on the People tab beside the person it belongs to, which is
                    where someone goes looking for a contact. */}
                <LinkedInAction
                  url={exhibitor.companyLinkedInUrl}
                  label={`${exhibitor.name} on LinkedIn`}
                  brand
                />

                {exhibitor.phone ? (
                  <a
                    href={`tel:${exhibitor.phone.replace(/\s+/g, "")}`}
                    className="inline-flex items-center gap-1.5 hover:text-indigo-600 dark:hover:text-indigo-300"
                  >
                    <Phone className="size-3.5 text-slate-400" />
                    {exhibitor.phone}
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-500">
                    <Phone className="size-3.5" />
                    {NOT_AVAILABLE}
                  </span>
                )}
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* Summary cards */}
      <div className="flex flex-wrap items-stretch justify-start gap-2.5">
        <SummaryCard
          label="Founded"
          value={orNotAvailable(founded?.value)}
          title={firmographicTitle(founded, "founded")}
        />
        <SummaryCard
          label="Employee Range"
          value={orNotAvailable(employeeRange?.value)}
          title={firmographicTitle(employeeRange, "employees")}
          action={<ViewPeopleButton companyName={exhibitor.name} onClick={openPeople} />}
        />
        <SummaryCard label="Head Quarter" value={orNotAvailable(hq)} />
      </div>

      {/* Trade show presence — above the tab bar rather than inside Overview,
          so it stays visible on every tab. Text is slate-900/white rather than
          the muted slate-600 used inside panels, because it is the one line
          that says why this company is in the CRM at all. */}
      <div className="rounded-[10px] border border-indigo-200 bg-indigo-50/60 p-3.5 shadow-sm dark:border-indigo-500/20 dark:bg-indigo-500/[0.07]">
        <div className="flex items-start gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-indigo-100 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Sparkles className="size-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[12px] font-bold text-slate-900 dark:text-white">
              Trade show presence
            </p>
            <p className="mt-0.5 text-[12px] font-medium text-slate-900 dark:text-white">
              Exhibiting at {eventLabel}
              {eventPlace.length ? ` — ${eventPlace.join(", ")}` : ""}
              {exhibitor.stand ? `, stand ${exhibitor.stand}` : ""}.
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div
        ref={tabsPanelRef}
        className="scroll-mt-4 rounded-[10px] border border-slate-200 bg-white shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]"
      >
        <div
          role="tablist"
          aria-label={`${exhibitor.name} profile sections`}
          className="flex gap-1 overflow-x-auto border-b border-slate-200 px-2 dark:border-[#22304A]"
        >
          {TABS.map((tab) => (
            <button
              key={tab}
              ref={tab === "People" ? peopleTabRef : undefined}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              onClick={() => selectTab(tab)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-[12px] font-semibold transition-colors",
                activeTab === tab
                  ? "border-b-2 border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              )}
            >
              {tab === "Other Location" ? <MapPinned className="size-3.5" aria-hidden="true" /> : null}
              {tab}
            </button>
          ))}
        </div>

        <div className="p-3.5">
          {activeTab === "Overview" ? (
            <div className="space-y-2.5">
              {/* Logo beside the company's own description. The description is
                  the og:description/meta description from the exhibitor's
                  official site, fetched server-side and stored on the record,
                  so the page does not re-fetch a third-party site on every
                  render. First-party copy — never generated or paraphrased. */}
              <Panel>
                <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                  <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-slate-200 bg-white dark:border-[#22304A] dark:bg-[#0B1220]">
                    {exhibitor.logoUrl && !logoFailed ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={exhibitor.logoUrl}
                        alt={`${exhibitor.name} logo`}
                        loading="lazy"
                        className="max-h-24 max-w-[88%] object-contain p-1"
                        onError={() => setLogoFailed(true)}
                      />
                    ) : (
                      <span className="text-[26px] font-black tracking-tight text-indigo-500/60 dark:text-indigo-300/60">
                        {initials(exhibitor.name)}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold text-slate-900 dark:text-white">
                      Company description
                    </p>
                    {exhibitor.description?.trim() ? (
                      <>
                        <p className="mt-1.5 whitespace-pre-line text-[12px] leading-6 text-slate-700 dark:text-slate-300">
                          {exhibitor.description.trim()}
                        </p>
                        {/* No "Source: <domain>" line under the text (removed on
                            request). Rows Prismconnex wrote itself still say so,
                            so the company is never credited with our wording. */}
                        {exhibitor.descriptionSource === AUTHORED ? (
                          <p className="mt-2 text-[10px] italic text-amber-600 dark:text-amber-500/90">
                            Written by Prismconnex from public information — not the company&rsquo;s own wording.
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <p className="mt-1.5 text-[12px] leading-6 text-slate-400 dark:text-slate-500">
                        Description unavailable.
                      </p>
                    )}
                  </div>
                </div>
              </Panel>

              <Panel>
                <p className="mb-3 text-[12px] font-semibold text-slate-900 dark:text-white">
                  Exhibitor record
                </p>
                <div className="grid grid-cols-2 items-end gap-x-4 gap-y-3 md:grid-cols-5">
                  <Field label="Show" value={orNotAvailable(eventLabel)} />
                  <Field label="Stand" value={orNotAvailable(exhibitor.stand)} />
                  <Field label="Country" value={orNotAvailable(exhibitor.country)} />
                  {/* The source directory, not the exhibitor's own domain —
                      this row describes the BETT record. The company's real
                      website stays a live link in the header. Clickable, and
                      shown as the brand rather than the host: the extension
                      tells a reader nothing the link does not. */}
                  <LinkField
                    label="Official website"
                    value={orNotAvailable(brandFromDomain(directoryDomain))}
                    href={directoryUrl}
                    hint={
                      directoryUrl
                        ? `Open the ${directoryDomain} exhibitor directory in a new tab`
                        : undefined
                    }
                  />
                  <div className="flex justify-start md:justify-end">
                    <button
                      type="button"
                      onClick={() => router.push(exhibitorsHref)}
                      className="h-9 whitespace-nowrap rounded-[8px] bg-indigo-600 px-4 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400"
                    >
                      View Other Exhibitors
                    </button>
                  </div>
                </div>
              </Panel>

              <Panel>
                <p className="mb-3 text-[12px] font-semibold text-slate-900 dark:text-white">
                  Firmographics
                </p>
                {/* Shown whenever any of these fields has an answer. Founded
                    and employee range now come from the company's own site
                    first, so a row with no match in the discovery dataset can
                    still have real firmographics — the old `company ?` gate
                    would have hidden them. */}
                {company || founded || employeeRange || exhibitor.industry ? (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-5">
                    <Field
                      label="Founded"
                      value={orNotAvailable(founded?.value)}
                      title={firmographicTitle(founded, "founded")}
                    />
                    <Field
                      label="Employee range"
                      value={orNotAvailable(employeeRange?.value)}
                      title={firmographicTitle(employeeRange, "employees")}
                    />
                    <Field label="Headquarters" value={orNotAvailable(company?.headquarters)} />
                    <Field label="Region" value={orNotAvailable(company?.region)} />
                    {/* Fifth column, to match the Exhibitor record row above.
                        The sector comes from the exhibitor's own website, not
                        from company.category — every one of these rows was
                        imported under the bucket "trade show events", which
                        describes how we got the record rather than what the
                        company does. Where the site gave no clear answer the
                        field stays "Not available": a wrong sector would
                        mislead someone choosing who to meet, and a blank one
                        only leaves them to look. */}
                    <Field
                      label="Industry"
                      // "show-category": the company's own text decided nothing, so this is the sector of the
                      // show it exhibits at — labelled, never passed off as the company's own classification.
                      value={
                        !exhibitor.industry
                          ? NOT_AVAILABLE
                          : exhibitor.industrySource === "show-category"
                            ? `${exhibitor.industry} (show sector)`
                            : exhibitor.industry
                      }
                      title={
                        !exhibitor.industry || !exhibitor.industryEvidence.length
                          ? undefined
                          : exhibitor.industrySource === "show-category"
                            ? `Sector of the show this company ${exhibitor.industryEvidence[0]} — its own website gave no clear answer`
                            : `Classified from ${prettyDomain(exhibitor.industrySource?.replace(/^own-text:?/, "") || null) ?? "the company's own text"} — matched: ${exhibitor.industryEvidence.join(", ")}`
                      }
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Neither this company&rsquo;s own site nor the discovery dataset published
                    firmographics for it, so they are {NOT_AVAILABLE.toLowerCase()}.
                  </p>
                )}
              </Panel>
            </div>
          ) : null}

          {activeTab === "People" && data.prospeoEnabled ? (
            <ProspeoImportPanel exhibitorId={exhibitor.id} onImported={() => void load(true)} />
          ) : null}

          {activeTab === "People" ? (
            refreshing ? (
              <PeopleSkeleton />
            ) : data.contacts && data.contacts.length > 0 ? (
              <CompanyPeopleTable
                contacts={data.contacts}
                alwaysShowIcons={data.contactIconsAlways}
                alwaysShowCompanyIcon={data.companyIconAlways}
                limit={COMPANY_PEOPLE_PREVIEW}
                viewMoreHref={companyPeopleHref(exhibitor.id, exhibitor.name)}
                exhibitorId={exhibitor.id}
              />
            ) : contactName || exhibitor.designation || exhibitor.email ? (
              <Panel>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-[12px] font-bold text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300">
                      {contactName ? initials(contactName) : <User className="size-4" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-white">
                        {orNotAvailable(contactName)}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {orNotAvailable(exhibitor.designation)}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                        {exhibitor.email ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                            <Mail className="size-3.5 text-slate-400" />
                            <RevealableEmail value={exhibitor.email} />
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-500">
                            <Mail className="size-3.5" />
                            {NOT_AVAILABLE}
                          </span>
                        )}
                        {exhibitor.phone ? (
                          <a
                            href={`tel:${exhibitor.phone.replace(/\s+/g, "")}`}
                            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-300"
                          >
                            <Phone className="size-3.5 text-slate-400" />
                            {exhibitor.phone}
                          </a>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-500">
                            <Phone className="size-3.5" />
                            {NOT_AVAILABLE}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <LinkedInAction url={exhibitor.personLinkedInUrl} label="Contact LinkedIn" />
                    <LinkedInAction
                      url={exhibitor.companyLinkedInUrl}
                      label="Company LinkedIn"
                      brand
                    />
                  </div>
                </div>
              </Panel>
            ) : (
              <EmptyState
                title="No people on record yet"
                hint="The show directory published no contact for this exhibitor."
              />
            )
          ) : null}

          {activeTab === "Events" ? (
            <Panel>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300">
                    <CalendarDays className="size-4" />
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold text-slate-900 dark:text-white">
                      {eventLabel}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      {eventPlace.join(" · ")}
                      {exhibitor.stand ? ` · Stand ${exhibitor.stand}` : ""}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300">
                  Exhibiting
                </span>
              </div>
            </Panel>
          ) : null}

          {activeTab === "Deals" ? (
            <EmptyState
              title="No deals yet"
              hint={`Deals raised against ${exhibitor.name} will appear here.`}
            />
          ) : null}

          {activeTab === "Activity" ? (
            <EmptyState
              title="No activity yet"
              hint="Emails, calls and meetings logged for this company will appear here."
            />
          ) : null}

          {activeTab === "Other Location" ? (
            <ExhibitorOtherLocations exhibitorId={exhibitor.id} companyName={exhibitor.name} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
