"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  ExternalLink,
  Globe,
  Info,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Send,
  Sparkles,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CONTACT_COLUMNS,
  buildContactRows,
  usesContactsTable,
  type ContactRow,
  type MessageAction as MessageActionState,
  type StoredContact,
} from "@/lib/exhibitors/exhibitor-contacts";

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
  email: string | null;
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

type ProfileResponse = {
  exhibitor: ExhibitorProfile;
  company: CompanyMatch | null;
  matchedBy: "domain" | "name" | null;
  /** Stored company contacts — sent only for the contacts-table profiles (4Matrix, AB Studios at BETT 2027); empty or absent for all others. */
  contacts?: StoredContact[];
};

const TABS = ["Overview", "People", "Events", "Deals", "Activity"] as const;
type Tab = (typeof TABS)[number];

const NOT_AVAILABLE = "Not available";
/** descriptionSource value meaning the text is ours, not the company's. */
const AUTHORED = "authored";

/** Empty string and whitespace count as missing, not just null. */
function orNotAvailable(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : NOT_AVAILABLE;
}

function prettyDomain(url: string | null): string | null {
  if (!url) return null;
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "") || null;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  const missing = value === NOT_AVAILABLE;
  return (
    <div className="rounded-[10px] border border-slate-200 bg-white p-2.5 shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]">
      <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </p>
      <p
        className={cn(
          "mt-1 truncate text-[12px] font-semibold",
          missing ? "text-slate-400 dark:text-slate-500" : "text-slate-900 dark:text-white"
        )}
        title={value}
      >
        {value}
      </p>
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
 * Message envelope beside a contact's LinkedIn icon (contacts table only). Active — LinkedIn blue, opens the
 * contact's own verified message link in a new tab — only for state 'available'
 * (lib/exhibitors/exhibitor-contacts.ts: LINKEDIN_MESSAGE_LINKS). Otherwise greyed out with no link, never the
 * profile page as a stand-in. Focusable either way, with a tooltip on hover and keyboard focus.
 */
function MessageAction({ action, name }: { action: MessageActionState; name: string }) {
  const shared =
    "group relative inline-flex size-8 items-center justify-center rounded-[8px] border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400";
  // The tooltip always reads "InMail"; a disabled envelope adds why underneath, so it never looks usable.
  const reason =
    action.state === "available"
      ? null
      : action.state === "premium-required"
        ? "LinkedIn Premium (InMail) required — direct message not available"
        : "LinkedIn message link not yet verified";
  const tooltip = (
    <span
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-[6px] bg-slate-900 px-2 py-1 text-center text-[10px] font-semibold text-white opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 dark:bg-[#0B1220] dark:ring-1 dark:ring-[#22304A]"
    >
      InMail
      {reason ? <span className="block text-[9px] font-medium text-slate-300 dark:text-slate-400">{reason}</span> : null}
    </span>
  );
  // Lucide "send": the outlined paper plane pointing up-right, as on LinkedIn's Message button.
  const icon = <Send className="size-4" strokeWidth={2} aria-hidden="true" />;

  if (action.state !== "available") {
    return (
      <span
        tabIndex={0}
        role="button"
        aria-disabled="true"
        aria-label={`InMail ${name} — not available: ${reason}`}
        className={cn(
          shared,
          "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-500"
        )}
      >
        {icon}
        {tooltip}
      </span>
    );
  }

  return (
    <a
      href={action.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`InMail ${name} on LinkedIn`}
      className={cn(shared, "border-slate-200 bg-white hover:border-indigo-300 dark:border-[#22304A] dark:bg-[#0B1220]")}
      style={{ color: LINKEDIN_BLUE }}
    >
      {icon}
      {tooltip}
    </a>
  );
}

/**
 * All of a company's contacts as one horizontal table — used ONLY on the 4Matrix and AB Studios (BETT 2027) profiles
 * (see usesContactsTable). Columns in the agreed order (CONTACT_COLUMNS); LinkedIn columns are icons that open
 * the stored URL in a new tab; an empty field stays an empty cell. Other exhibitors keep the single-contact card.
 */
function ContactsTable({ rows }: { rows: ContactRow[] }) {
  const cell = "whitespace-nowrap px-3 py-2.5 align-middle";
  return (
    <div className="overflow-x-auto rounded-[10px] border border-slate-200 dark:border-[#22304A]">
      <table className="w-full min-w-[900px] text-left text-[12px]">
        <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:border-[#22304A] dark:bg-[#0B1220] dark:text-slate-400">
          <tr>
            {CONTACT_COLUMNS.map((column) => (
              <th key={column} scope="col" className="whitespace-nowrap px-3 py-2.5 font-semibold">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-[#22304A] dark:text-slate-200">
          {rows.map((row) => (
            <tr key={row.key} className="hover:bg-slate-50/70 dark:hover:bg-[#0B1220]/60">
              <td className={cn(cell, "font-semibold text-slate-900 dark:text-white")}>{row.fullName}</td>
              <td className={cell}>
                <div className="flex items-center gap-1.5">
                  {/* LinkedIn always holds the first slot: with no profile it is an empty spacer of the same size,
                      so the message icon sits second on every row instead of sliding into LinkedIn's place. */}
                  {row.contactLinkedInUrl ? (
                    <LinkedInAction url={row.contactLinkedInUrl} label={`${row.fullName} on LinkedIn`} />
                  ) : (
                    <span aria-hidden="true" className="inline-block size-8 shrink-0" />
                  )}
                  <MessageAction action={row.message} name={row.fullName} />
                </div>
              </td>
              <td className={cell}>{row.company}</td>
              <td className={cell}>
                {row.companyLinkedInUrl ? (
                  <LinkedInAction url={row.companyLinkedInUrl} label={`${row.company} on LinkedIn`} brand />
                ) : null}
              </td>
              {/* The one column allowed to wrap: a long title ("Content & Quality Assurance Specialist") would
                  otherwise widen the table past the panel and clip Country off the right edge. */}
              <td className="px-3 py-2.5 align-middle">
                <div className="min-w-[150px] max-w-[220px]">{row.jobTitle}</div>
              </td>
              <td className={cell}>
                {row.email ? (
                  <a href={`mailto:${row.email}`} className="hover:text-indigo-600 hover:underline dark:hover:text-indigo-300">
                    {row.email}
                  </a>
                ) : null}
              </td>
              <td className={cell}>
                {row.mobile ? (
                  <a href={`tel:${row.mobile.replace(/\s+/g, "")}`} className="hover:text-indigo-600 dark:hover:text-indigo-300">
                    {row.mobile}
                  </a>
                ) : null}
              </td>
              <td className={cell}>{row.country}</td>
            </tr>
          ))}
        </tbody>
      </table>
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
  const router = useRouter();

  const load = useCallback(async () => {
    setLoading(true);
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
    }
  }, [exhibitorId]);

  useEffect(() => {
    void load();
  }, [load]);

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
  const domain = prettyDomain(exhibitor.website);
  const contactName = [exhibitor.firstName, exhibitor.lastName].filter(Boolean).join(" ");
  // The contacts table is for the listed rows alone (4Matrix, AB Studios at BETT 2027); null everywhere else, so the card renders.
  const tableRows = usesContactsTable(exhibitor) ? buildContactRows(exhibitor, data.contacts ?? []) : [];
  const contactsTableRows = tableRows.length ? tableRows : null;
  // The show's own country is the only location the directory publishes; the
  // matched company's headquarters is richer (city + country) when present.
  const hq = company?.headquarters?.trim() || exhibitor.country?.trim() || null;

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
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
        <SummaryCard label="Founded" value={orNotAvailable(company?.founded)} />
        <SummaryCard label="Employee Range" value={orNotAvailable(company?.employeeRange)} />
        <SummaryCard label="HQ" value={orNotAvailable(hq)} />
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
              Exhibiting at {EVENT_LABEL} — {EVENT_LOCATION}, {EVENT_DATES}
              {exhibitor.stand ? `, stand ${exhibitor.stand}` : ""}.
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="rounded-[10px] border border-slate-200 bg-white shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]">
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 px-2 dark:border-[#22304A]">
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                "whitespace-nowrap px-3 py-2.5 text-[12px] font-semibold transition-colors",
                activeTab === tab
                  ? "border-b-2 border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              )}
            >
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
                        <p className="mt-1.5 text-[12px] leading-6 text-slate-700 dark:text-slate-300">
                          {exhibitor.description.trim()}
                        </p>
                        {/* Where the words came from. "Source: <domain>" used
                            to show for every row, which would have credited
                            the company for text it never wrote once we began
                            filling gaps ourselves. Authored rows say so. */}
                        {exhibitor.descriptionSource === AUTHORED ? (
                          <p className="mt-2 text-[10px] italic text-amber-600 dark:text-amber-500/90">
                            Written by Prismconnex from public information — not the company&rsquo;s own wording.
                          </p>
                        ) : exhibitor.descriptionSource ?? domain ? (
                          <p className="mt-2 text-[10px] text-slate-400 dark:text-slate-500">
                            Source: {exhibitor.descriptionSource ?? domain}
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
                  <Field label="Show" value={EVENT_LABEL} />
                  <Field label="Stand" value={orNotAvailable(exhibitor.stand)} />
                  <Field label="Country" value={orNotAvailable(exhibitor.country)} />
                  {/* The source directory, not the exhibitor's own domain —
                      this row describes the BETT record. The company's real
                      website stays a live link in the header. */}
                  <Field label="Official website" value={BETT_DIRECTORY_DOMAIN} />
                  <div className="flex justify-start md:justify-end">
                    <button
                      type="button"
                      onClick={() => router.push(EXHIBITORS_LIST_HREF)}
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
                {company ? (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-5">
                    <Field label="Founded" value={orNotAvailable(company.founded)} />
                    <Field label="Employee range" value={orNotAvailable(company.employeeRange)} />
                    <Field label="Headquarters" value={orNotAvailable(company.headquarters)} />
                    <Field label="Region" value={orNotAvailable(company.region)} />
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
                      value={exhibitor.industry ?? NOT_AVAILABLE}
                      title={exhibitor.industry && exhibitor.industryEvidence.length
                        ? `Classified from ${prettyDomain(exhibitor.industrySource) ?? "the company website"} — matched: ${exhibitor.industryEvidence.join(", ")}`
                        : undefined}
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    No matching company record, so firmographics are {NOT_AVAILABLE.toLowerCase()}.
                  </p>
                )}
              </Panel>
            </div>
          ) : null}

          {/* 4Matrix and AB Studios (BETT 2027) only — exact row id and event: every contact as a table. */}
          {activeTab === "People" && contactsTableRows ? (
            <ContactsTable rows={contactsTableRows} />
          ) : null}

          {/* Every other exhibitor: the original single-contact card, unchanged. */}
          {activeTab === "People" && !contactsTableRows ? (
            contactName || exhibitor.designation || exhibitor.email ? (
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
                          <a
                            href={`mailto:${exhibitor.email}`}
                            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-300"
                          >
                            <Mail className="size-3.5 text-slate-400" />
                            {exhibitor.email}
                          </a>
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
                title="No named contact"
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
                      {EVENT_LABEL}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      {EVENT_LOCATION} · {EVENT_DATES}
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
        </div>
      </div>

      {/* Matched company footnote — states plainly whether firmographics came
          from a real match, so an empty Founded card is never ambiguous. */}
      <div className="flex items-center gap-2 px-1 text-[10px] text-slate-500 dark:text-slate-400">
        <Building2 className="size-3" />
        {company
          ? `Firmographics from the matched company record "${company.name}" (matched by ${data.matchedBy}).`
          : "No matching company record in the discovery dataset."}
      </div>
    </div>
  );
}
