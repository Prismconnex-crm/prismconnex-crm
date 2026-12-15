"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Globe2,
  Hash,
  Info,
  Landmark,
  Map as MapIcon,
  MapPin,
  MapPinCheck,
  MapPinned,
  Navigation,
  RefreshCw,
  Route,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Portal as TooltipPortal } from "@radix-ui/react-tooltip";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  fullAddress,
  googleMapsUrl,
  OFFICE_TYPE_LABEL,
  type LocationSummary,
  type OfficeType,
} from "@/lib/exhibitors/locations";
import type { LocationDto } from "@/lib/exhibitors/location-service";

/**
 * Other Location tab: every office an exhibitor publishes on its own website.
 *
 * Fed by GET /api/exhibitors/[id]/locations, which is filled by
 * scripts/enrich-exhibitor-locations.mjs for BETT only. Every other event
 * answers eligible: false and gets the "pending import" state — the tab never
 * implies data exists where it was not imported. A field the page did not print
 * renders "Not available"; nothing here is derived or geocoded.
 */

type LocationsResponse = {
  eligible: boolean;
  importStatus: string;
  job: {
    status: string;
    attempts: number;
    lastError: string | null;
    pagesChecked: string[];
    contactPageUrl: string | null;
    finishedAt: string | null;
  } | null;
  officialWebsite?: string | null;
  locations: LocationDto[];
  summary: LocationSummary;
};

const NOT_AVAILABLE = "Not available";

const STATUS_STYLE: Record<string, { label: string; className: string }> = {
  VERIFIED: {
    label: "Verified",
    className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300",
  },
  PARTIALLY_VERIFIED: {
    label: "Partially verified",
    className: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/25 dark:bg-sky-500/10 dark:text-sky-300",
  },
  NEEDS_REVIEW: {
    label: "Needs review",
    className: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300",
  },
};

/* -------------------------------------------------------------------------- */
/* Small building blocks                                                       */
/* -------------------------------------------------------------------------- */

/** Icon control with a hover glow, a scale, a tooltip, and a visible focus ring. */
function IconAction({
  label,
  href,
  onClick,
  children,
  disabled,
  compact,
}: {
  label: string;
  href?: string | null;
  onClick?: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  /** Smaller control for use inline beside a value. */
  compact?: boolean;
}) {
  const className = cn(
    compact ? "size-6 rounded-[7px]" : "size-9 rounded-[10px]",
    "group/icon inline-flex shrink-0 items-center justify-center border transition-[transform,box-shadow,border-color,color] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#111B2E] motion-reduce:transition-none",
    disabled
      ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-300 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-600"
      : "cursor-pointer border-indigo-100 bg-white text-indigo-600 hover:scale-110 hover:border-indigo-300 hover:shadow-[0_0_0_4px_rgba(99,102,241,0.12),0_6px_18px_-6px_rgba(99,102,241,0.55)] motion-reduce:hover:scale-100 dark:border-indigo-500/20 dark:bg-[#0B1220] dark:text-indigo-300 dark:hover:border-indigo-400/50"
  );
  const trigger = disabled ? (
    <span role="button" aria-label={`${label} — ${NOT_AVAILABLE}`} aria-disabled="true" tabIndex={0} className={className}>
      {children}
    </span>
  ) : href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} className={className}>
      {children}
    </a>
  ) : (
    <button type="button" onClick={onClick} aria-label={label} className={className}>
      {children}
    </button>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      {/* Portalled so a card's overflow-hidden never clips it. */}
      <TooltipPortal>
        <TooltipContent
          side="top"
          className="z-[60] border border-slate-200 bg-white text-[11px] font-medium text-slate-700 shadow-lg dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-200"
        >
          {disabled ? `${label} — ${NOT_AVAILABLE}` : label}
        </TooltipContent>
      </TooltipPortal>
    </Tooltip>
  );
}

function StatCard({ icon: Icon, label, value }: { icon: typeof MapPin; label: string; value: string }) {
  return (
    <div className="group relative overflow-hidden rounded-[12px] border border-white/60 bg-white/70 px-3.5 py-3 shadow-sm backdrop-blur-md transition-shadow duration-300 hover:shadow-md dark:border-white/[0.06] dark:bg-white/[0.03]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-6 -top-6 size-16 rounded-full bg-indigo-400/10 blur-2xl transition-opacity duration-300 group-hover:opacity-100 dark:bg-indigo-400/15"
      />
      <div className="flex items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-[8px] bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300">
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">{label}</p>
      </div>
      <p className="mt-2 truncate text-[17px] font-bold text-slate-950 dark:text-white" title={value}>
        {value}
      </p>
    </div>
  );
}

function DetailField({
  icon: Icon,
  label,
  value,
  className,
  children,
}: {
  icon: typeof MapPin;
  label: string;
  value?: string | null;
  className?: string;
  children?: React.ReactNode;
}) {
  const missing = !children && !value?.trim();
  return (
    <div className={cn("min-w-0", className)}>
      <p className="flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        <Icon className="size-3 shrink-0" aria-hidden="true" />
        {label}
      </p>
      <div
        className={cn(
          "mt-1 break-words text-[12.5px] font-medium leading-5",
          missing ? "text-slate-400 dark:text-slate-500" : "text-slate-900 dark:text-slate-100"
        )}
      >
        {children ?? (missing ? NOT_AVAILABLE : value)}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* One office                                                                  */
/* -------------------------------------------------------------------------- */

function LocationCard({ location, companyName }: { location: LocationDto; companyName: string }) {
  const [copied, setCopied] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const isHq = location.officeType === "HEADQUARTERS";
  const typeLabel = OFFICE_TYPE_LABEL[location.officeType as OfficeType] ?? "Office Location";
  const address = fullAddress(location);
  const mapsUrl = googleMapsUrl(location);
  const status = STATUS_STYLE[location.verificationStatus] ?? STATUS_STYLE.NEEDS_REVIEW;
  const place = [location.city, location.country].filter(Boolean).join(", ");
  const title = location.officeName ?? (place ? `${typeLabel} — ${place}` : typeLabel);
  const exactLocation = [location.streetAddress, location.addressLine2].filter(Boolean).join(", ");
  const sourceIsContact = /contact/i.test(location.sourceName);
  const countryUrl = location.country ? `https://en.wikipedia.org/wiki/${encodeURIComponent(location.country.replace(/\s+/g, "_"))}` : null;

  const copy = useCallback(async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      // Older browsers / insecure contexts: a hidden textarea still copies.
      const area = document.createElement("textarea");
      area.value = address;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }, [address]);

  return (
    <article
      aria-label={`${title}, ${companyName}`}
      className={cn(
        "group/card relative flex flex-col overflow-hidden rounded-[14px] border bg-white/80 p-4 shadow-sm backdrop-blur-md transition-[transform,box-shadow] duration-300 hover:-translate-y-0.5 hover:shadow-lg motion-reduce:transition-none motion-reduce:hover:translate-y-0 dark:bg-[#111B2E]/80",
        isHq
          ? "border-indigo-200 shadow-indigo-500/5 dark:border-indigo-500/30"
          : "border-slate-200 dark:border-[#22304A]"
      )}
    >
      {/* Headquarters: a thin gradient crown and a faint glow, nothing louder. */}
      {isHq ? (
        <>
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-indigo-500 via-violet-500 to-indigo-500" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 size-32 rounded-full bg-indigo-500/10 blur-3xl dark:bg-indigo-400/15" />
        </>
      ) : null}

      <header className="relative flex items-start gap-3">
        <IconAction label={mapsUrl ? "View exact location" : "Exact location"} href={mapsUrl} disabled={!mapsUrl}>
          <MapPin className="size-4 transition-transform duration-200 group-hover/icon:-translate-y-px" aria-hidden="true" />
        </IconAction>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider",
                isHq ? "text-indigo-600 dark:text-indigo-300" : "text-slate-500 dark:text-slate-400"
              )}
            >
              {isHq ? <Landmark className="size-3" aria-hidden="true" /> : <Building2 className="size-3" aria-hidden="true" />}
              {typeLabel}
              {location.officeType === "UNCLASSIFIED" ? <span className="font-medium normal-case tracking-normal">(type not stated)</span> : null}
            </span>
          </div>
          <h4 className="mt-0.5 text-[14px] font-bold leading-5 text-slate-950 dark:text-white">{title}</h4>
        </div>
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold", status.className)}>
          <MapPinCheck className="size-3" aria-hidden="true" />
          {status.label}
        </span>
      </header>

      <div className="relative mt-4 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <DetailField icon={Building2} label="Office type" value={location.officeName ? `${location.officeName}` : typeLabel} />
        <DetailField icon={MapIcon} label="State / Region" value={location.state ?? location.region} />
        <DetailField icon={MapPin} label="City" value={location.city} />
        <DetailField icon={Globe2} label="Country" value={location.country}>
          {location.country ? (
            <span className="inline-flex items-center gap-2">
              {location.country}
              <IconAction label="View country information" href={countryUrl} compact>
                <Globe2 className="size-3" aria-hidden="true" />
              </IconAction>
            </span>
          ) : undefined}
        </DetailField>
        <DetailField icon={Route} label="Exact location" value={exactLocation} className="sm:col-span-2" />
        <DetailField icon={Hash} label="Postal code" value={location.postalCode} />
        <DetailField icon={ExternalLink} label="Source" value={location.sourceName}>
          <a
            href={location.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex max-w-full items-center gap-1 text-indigo-600 underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none dark:text-indigo-300"
            title={location.sourceUrl}
          >
            <span className="truncate">{location.sourceName}</span>
            <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
          </a>
        </DetailField>
      </div>

      {/* Actions */}
      <div className="relative mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-[#22304A]">
        <button
          type="button"
          onClick={() => void copy()}
          disabled={!address}
          aria-label={address ? `Copy full address of ${title}` : "Copy address — Not available"}
          className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white px-3 text-[11.5px] font-semibold text-slate-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-200 dark:hover:text-indigo-300"
        >
          {copied ? <Check className="size-3.5 text-emerald-500" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          <span aria-live="polite">{copied ? "Copied" : "Copy address"}</span>
        </button>
        {mapsUrl ? (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="relative inline-flex h-8 items-center gap-1.5 overflow-hidden rounded-[8px] bg-gradient-to-r from-indigo-600 to-violet-600 px-3 text-[11.5px] font-semibold text-white shadow-sm shadow-indigo-500/30 ring-1 ring-inset ring-white/20 transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:shadow-md hover:shadow-violet-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:hover:translate-y-0 dark:from-indigo-500 dark:to-violet-500 dark:focus-visible:ring-offset-[#111B2E]"
          >
            <Navigation className="size-3.5" aria-hidden="true" />
            Open in Google Maps
          </a>
        ) : null}
        <div className="ml-auto flex items-center gap-1.5">
          <IconAction label="Visit official website" href={location.officialWebsite} disabled={!location.officialWebsite}>
            <Globe className="size-3.5" aria-hidden="true" />
          </IconAction>
          <IconAction
            label={sourceIsContact ? "Open official contact page" : "Open official source page"}
            href={location.sourceUrl}
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </IconAction>
          <IconAction label={showSource ? "Hide source details" : "View source details"} onClick={() => setShowSource((open) => !open)}>
            <Info className="size-3.5" aria-hidden="true" />
          </IconAction>
        </div>
      </div>

      {showSource ? (
        <div className="relative mt-3 rounded-[10px] border border-slate-200 bg-slate-50/80 p-3 text-[11px] leading-5 text-slate-600 dark:border-[#22304A] dark:bg-[#0B1220]/80 dark:text-slate-300">
          <p className="font-semibold text-slate-800 dark:text-slate-100">Source details</p>
          <p className="mt-1 break-all">
            <span className="font-medium">Page:</span>{" "}
            <a href={location.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline dark:text-indigo-300">
              {location.sourceUrl}
            </a>
          </p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
            {location.evidence.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/* Distribution panel                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Where the offices are. No map service is configured in this project, so this
 * is a labelled distribution panel — not a decorative map pretending to work —
 * and every marker opens the real address in Google Maps.
 */
function DistributionPanel({ locations }: { locations: LocationDto[] }) {
  const byCountry = useMemo(() => {
    const groups = new Map<string, LocationDto[]>();
    for (const location of locations) {
      const key = location.country?.trim() || "Country not stated";
      groups.set(key, [...(groups.get(key) ?? []), location]);
    }
    return Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [locations]);

  return (
    <section
      aria-label="Geographic distribution"
      className="relative overflow-hidden rounded-[14px] border border-slate-200 bg-gradient-to-br from-white via-indigo-50/40 to-violet-50/40 p-4 dark:border-[#22304A] dark:from-[#0E1728] dark:via-[#111B2E] dark:to-[#151A36]"
    >
      {/* Faint coordinate grid — texture only, no fake geography. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.35] dark:opacity-20"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(99,102,241,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(99,102,241,0.12) 1px, transparent 1px)",
          backgroundSize: "28px 28px",
        }}
      />
      <div className="relative flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-[12px] font-bold text-slate-900 dark:text-white">
          <MapIcon className="size-4 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />
          Geographic distribution
        </p>
      </div>
      <ul className="relative mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {byCountry.map(([country, rows]) => (
          <li key={country} className="rounded-[10px] border border-white/70 bg-white/70 p-2.5 backdrop-blur-sm dark:border-white/[0.06] dark:bg-white/[0.03]">
            <p className="flex items-center justify-between gap-2 text-[11.5px] font-bold text-slate-900 dark:text-white">
              <span className="flex min-w-0 items-center gap-1.5">
                <Globe2 className="size-3.5 shrink-0 text-indigo-500 dark:text-indigo-300" aria-hidden="true" />
                <span className="truncate">{country}</span>
              </span>
              <span className="rounded-full bg-indigo-600/10 px-1.5 text-[10px] font-bold tabular-nums text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-200">
                {rows.length}
              </span>
            </p>
            <ul className="mt-1.5 space-y-1">
              {rows.map((row) => {
                const url = googleMapsUrl(row);
                const label = `${row.city ?? row.state ?? "City not stated"} · ${OFFICE_TYPE_LABEL[row.officeType as OfficeType] ?? "Office Location"}`;
                return (
                  <li key={row.id}>
                    {url ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group/marker flex items-center gap-1.5 rounded-[6px] text-[11px] text-slate-600 transition-colors hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:text-slate-300 dark:hover:text-indigo-300"
                      >
                        <span className="relative flex size-2.5 items-center justify-center">
                          <span className="absolute inline-flex size-full rounded-full bg-indigo-400/50 opacity-0 transition-opacity group-hover/marker:animate-ping group-hover/marker:opacity-100 motion-reduce:hidden" />
                          <span className={cn("relative inline-flex size-2 rounded-full", row.officeType === "HEADQUARTERS" ? "bg-violet-600 dark:bg-violet-400" : "bg-indigo-500 dark:bg-indigo-400")} />
                        </span>
                        <span className="truncate">{label}</span>
                      </a>
                    ) : (
                      <span className="flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                        <span className="inline-flex size-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                        {label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* States                                                                      */
/* -------------------------------------------------------------------------- */

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Loading locations" className="space-y-3">
      <div className="h-12 w-72 animate-pulse rounded-[10px] bg-slate-100 motion-reduce:animate-none dark:bg-[#1A2740]" />
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-[74px] animate-pulse rounded-[12px] bg-slate-100 motion-reduce:animate-none dark:bg-[#1A2740]" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="h-64 animate-pulse rounded-[14px] bg-slate-100 motion-reduce:animate-none dark:bg-[#1A2740]" />
        ))}
      </div>
    </div>
  );
}

function StatePanel({
  icon: Icon,
  badge,
  title,
  text,
  tone = "indigo",
  children,
}: {
  icon: typeof MapPin;
  badge: string;
  title: string;
  text: string;
  tone?: "indigo" | "amber";
  children?: React.ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-[14px] border border-dashed border-slate-300 bg-gradient-to-br from-white to-indigo-50/40 px-6 py-12 text-center dark:border-[#2A3A57] dark:from-[#111B2E] dark:to-[#141B34]">
      <div className="relative mx-auto flex size-14 items-center justify-center">
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-0 animate-ping rounded-full opacity-30 [animation-duration:2.4s] motion-reduce:hidden",
            tone === "amber" ? "bg-amber-300" : "bg-indigo-300 dark:bg-indigo-500/50"
          )}
        />
        <span
          className={cn(
            "relative flex size-14 items-center justify-center rounded-full border",
            tone === "amber"
              ? "border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
              : "border-indigo-200 bg-white text-indigo-600 dark:border-indigo-500/30 dark:bg-[#0B1220] dark:text-indigo-300"
          )}
        >
          <Icon className="size-6" aria-hidden="true" />
        </span>
      </div>
      <span
        className={cn(
          "mt-4 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
          tone === "amber"
            ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300"
            : "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-300"
        )}
      >
        {badge}
      </span>
      <p className="mt-3 text-[14px] font-bold text-slate-900 dark:text-white">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-[12px] leading-5 text-slate-600 dark:text-slate-300">{text}</p>
      {children}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab                                                                         */
/* -------------------------------------------------------------------------- */

export function ExhibitorOtherLocations({ exhibitorId, companyName }: { exhibitorId: string; companyName: string }) {
  const [data, setData] = useState<LocationsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/exhibitors/${encodeURIComponent(exhibitorId)}/locations`);
      if (!response.ok) throw new Error(`Request failed (${response.status})`);
      setData((await response.json()) as LocationsResponse);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load locations");
    } finally {
      setLoading(false);
    }
  }, [exhibitorId]);

  useEffect(() => {
    void load();
  }, [load]);

  const header = (
    <div className="flex items-start gap-3">
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-500/30 ring-1 ring-inset ring-white/20 dark:from-indigo-500 dark:to-violet-500">
        <MapPinned className="size-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <h3 className="text-[16px] font-bold tracking-tight text-slate-950 dark:text-white">Other Location</h3>
        <p className="mt-0.5 text-[12px] text-slate-600 dark:text-slate-300">
          Explore verified headquarters, regional offices and international locations for this exhibitor.
        </p>
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (loading) {
    body = <Skeleton />;
  } else if (error || !data) {
    body = (
      <StatePanel icon={AlertTriangle} tone="amber" badge="Unavailable" title="Locations could not be loaded" text={error ?? "Unknown error"}>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 hover:border-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-200"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Retry
        </button>
      </StatePanel>
    );
  } else if (!data.eligible) {
    body = (
      <StatePanel
        icon={MapPin}
        badge="Pending import"
        title="Location information pending import"
        text="Detailed office location information has not been imported for this event yet."
      />
    );
  } else if (!data.locations.length) {
    const status = data.importStatus;
    const pages = data.job?.pagesChecked ?? [];
    body =
      status === "PENDING" ? (
        <StatePanel
          icon={Clock}
          badge="Awaiting processing"
          title="Location import queued"
          text="This exhibitor is in the location import but has not been processed yet."
        />
      ) : (
        <StatePanel
          icon={status === "FAILED" ? AlertTriangle : MapPin}
          tone={status === "FAILED" ? "amber" : "indigo"}
          badge={status === "FAILED" ? "Import failed" : "No official location found"}
          title={status === "FAILED" ? "The official website could not be read" : "No office address published"}
          text={
            status === "FAILED"
              ? `${data.job?.lastError ?? "The website did not respond."} It will be retried on the next import run.`
              : `${companyName}'s official website does not print an office address on the pages checked, so none is shown.`
          }
        >
          {pages.length ? (
            <details className="mx-auto mt-4 max-w-md text-left text-[11px] text-slate-600 dark:text-slate-300">
              <summary className="flex cursor-pointer items-center justify-center gap-1 font-semibold text-indigo-600 dark:text-indigo-300">
                Pages checked ({pages.length}) <ChevronDown className="size-3" aria-hidden="true" />
              </summary>
              <ul className="mt-2 space-y-1">
                {pages.map((page) => (
                  <li key={page} className="truncate">
                    <a href={page} target="_blank" rel="noopener noreferrer" className="hover:text-indigo-600 hover:underline dark:hover:text-indigo-300">
                      {page}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </StatePanel>
      );
  } else {
    const { summary } = data;
    body = (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
          <StatCard icon={MapPinned} label="Total locations" value={String(summary.total)} />
          <StatCard icon={Globe2} label="Countries covered" value={String(summary.countries)} />
          <StatCard icon={Landmark} label="Headquarters" value={String(summary.headquarters)} />
          <StatCard icon={Building2} label="Regional offices" value={String(summary.regional)} />
          <StatCard
            icon={Clock}
            label="Last updated"
            value={
              summary.lastUpdated
                ? new Date(summary.lastUpdated).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
                : NOT_AVAILABLE
            }
          />
        </div>
        <DistributionPanel locations={data.locations} />
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.locations.map((location) => (
            <LocationCard key={location.id} location={location} companyName={companyName} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={150}>
      <div className="space-y-4">
        {header}
        {body}
      </div>
    </TooltipProvider>
  );
}
