"use client";

import Link from "next/link";
import { ArrowRight, Send } from "lucide-react";
import type { CompanyContactView } from "@/lib/companies/company-contacts";
import { RevealableEmail, RevealQuotaBadge } from "@/components/contact-reveal/revealable-email";
import { useContactReveal } from "@/components/contact-reveal/reveal-provider";
import type { ProtectedEmail } from "@/models/contact-reveal";
import { ContactListsProvider } from "@/components/contact-lists/contact-lists-provider";
import { ListsCell } from "@/components/contact-lists/lists-cell";

/**
 * People tab table for a company with an imported contact list
 * (see lib/companies/company-contacts.ts), matched to the 4Matrix People tab
 * reference: eight fixed columns, 36px icon buttons, contact LinkedIn (white
 * mark) beside a paper-plane message button, company LinkedIn in brand blue.
 *
 * Any field the source left empty renders as "-" — nothing is inferred. The
 * paper-plane only links out when the contact has a real messaging URL; no
 * imported source carries one yet, so it renders inert rather than linking
 * somewhere made up.
 */

const EMPTY = "-";

const COLUMNS = [
  "Full Name",
  "Contact LinkedIn",
  "Company",
  "Company LinkedIn",
  "Job Title",
  "Email ID",
  "Mobile Number",
  "Country",
  // "Add to list" button plus a compact tag for the contact's lists.
  "Lists",
] as const;

/**
 * One fixed look for every icon button, linked or not. The owner reported the
 * contact LinkedIn "lighting up" on rows with a revealed email: in practice the
 * only rows with both are directory contacts, and linked buttons used to be
 * drawn brighter (and hover-highlighted) than inert ones. Now colour, border,
 * background and opacity never depend on whether a URL or email exists — only
 * the cursor does.
 */
const ICON_BUTTON =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-[8px] border border-slate-200 bg-white dark:border-[#22304A] dark:bg-[#0B1220]";
const ICON_BUTTON_LIVE = "cursor-pointer";
const ICON_BUTTON_INERT = "cursor-default";
/**
 * LinkedIn mark colour — the official LinkedIn blue, used for both the contact
 * and the company icon (owner's 2026-11-22 spec), identical whether or not a
 * profile URL exists and whatever the email status.
 */
const CONTACT_LINKEDIN_COLOR = "text-[#0A66C2]";
/** Paper-plane colour — identical whether or not a messaging/email link exists. */
const PAPER_PLANE_COLOR = "text-slate-600 dark:text-slate-300";

function LinkedInGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="currentColor">
      <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM2.4 9.5h5.16V21H2.4zM9.6 9.5h4.95v1.57h.07c.69-1.24 2.38-2.3 4.4-2.3 3.68 0 4.58 2.3 4.58 5.6V21h-5.16v-5.6c0-1.34-.03-3.07-1.95-3.07-1.96 0-2.26 1.46-2.26 2.97V21H9.6z" />
    </svg>
  );
}

function Empty() {
  return <span className="text-slate-400 dark:text-slate-500">{EMPTY}</span>;
}

/**
 * Empty email/mobile cell. When a provider says the value exists but it was not
 * revealed (Prospeo status VERIFIED), say so instead of "-", so "not revealed"
 * and "none" are never confused. Rows without a status behave as before.
 */
function Unrevealed({ status, kind }: { status?: string | null; kind: "email" | "mobile" }) {
  if (status?.toUpperCase() === "VERIFIED") {
    return (
      <span
        className="text-[12px] italic text-slate-400 dark:text-slate-500"
        title={`A verified ${kind} exists in Prospeo but has not been revealed (revealing costs Prospeo credits).`}
      >
        Not revealed
      </span>
    );
  }
  return <Empty />;
}

function LinkedInButton({ url, label }: { url: string; label: string; brand?: boolean }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      className={`${ICON_BUTTON} ${ICON_BUTTON_LIVE} ${CONTACT_LINKEDIN_COLOR}`}
    >
      <LinkedInGlyph />
    </a>
  );
}

/** LinkedIn mark with no link behind it — same button, same colour, just not clickable. */
function LinkedInUnavailable({ name, kind = "profile" }: { name: string; kind?: "profile" | "page" }) {
  return (
    <span
      aria-disabled="true"
      title={`No LinkedIn ${kind} available for ${name}`}
      className={`${ICON_BUTTON} ${ICON_BUTTON_INERT} ${CONTACT_LINKEDIN_COLOR}`}
    >
      <LinkedInGlyph />
    </span>
  );
}

function MessageButton({ url, name }: { url: string | null; name: string }) {
  if (!url) {
    return (
      <span
        aria-disabled="true"
        title={`No messaging link available for ${name}`}
        className={`${ICON_BUTTON} ${ICON_BUTTON_INERT} ${PAPER_PLANE_COLOR}`}
      >
        <Send className="size-4" strokeWidth={1.75} />
      </span>
    );
  }
  // mailto: hands off to the viewer's mail app (nothing is sent); a new tab
  // would only leave a blank page behind.
  const isMail = url.startsWith("mailto:");
  const label = isMail ? `Email ${name}` : `Message ${name}`;
  return (
    <a
      href={url}
      {...(isMail ? {} : { target: "_blank", rel: "noopener noreferrer" })}
      title={label}
      aria-label={label}
      className={`${ICON_BUTTON} ${ICON_BUTTON_LIVE} ${PAPER_PLANE_COLOR}`}
    >
      <Send className="size-4" strokeWidth={1.75} />
    </a>
  );
}

/** The revealed address, from the response or from a reveal made on this page. */
function useRevealedAddress(email: ProtectedEmail | null): string | null {
  const ctx = useContactReveal();
  if (!email) return null;
  if (email.state === "revealed") return email.email;
  return email.token ? ctx?.revealed[email.token] ?? null : null;
}

/** Paper-plane for a contact whose message link is their email: live only once revealed. */
function ContactMessageButton({ contact }: { contact: CompanyContactView }) {
  const address = useRevealedAddress(contact.email);
  const url = contact.messagingUrl ?? (contact.mailtoMessaging && address ? `mailto:${address}` : null);
  return <MessageButton url={url} name={contact.fullName} />;
}

const CELL = "whitespace-nowrap px-4 text-[13px] font-medium text-slate-700 dark:text-slate-200";

export function CompanyPeopleTable({
  contacts,
  alwaysShowIcons = false,
  alwaysShowCompanyIcon = false,
  limit,
  viewMoreHref,
  exhibitorId,
  companyHref,
}: {
  contacts: CompanyContactView[];
  /** Keep both contact icons on rows without a LinkedIn URL (inert) instead of "-". */
  alwaysShowIcons?: boolean;
  /** Keep the company LinkedIn logo on rows without a company page (inert) instead of "-". */
  alwaysShowCompanyIcon?: boolean;
  /** Show at most this many rows; with `viewMoreHref`, a "View more" link covers the rest. */
  limit?: number;
  viewMoreHref?: string;
  /** The company page the table sits on; recorded with a list membership. */
  exhibitorId?: string | null;
  /**
   * When set, the Company cell links to this details page (same tab). Left
   * unset on the company's own profile, where it would link to itself.
   */
  companyHref?: string | null;
}) {
  const visible = limit !== undefined && limit >= 0 ? contacts.slice(0, limit) : contacts;
  const hasMore = visible.length < contacts.length;
  const listKeys = visible.flatMap((contact) => (contact.listKey ? [contact.listKey] : []));
  return (
    <ContactListsProvider contactKeys={listKeys}>
    <div className="space-y-2">
    {visible.some((contact) => contact.email?.state === "masked") ? (
      <div className="flex justify-end">
        <RevealQuotaBadge />
      </div>
    ) : null}
    <div className="overflow-hidden rounded-[12px] border border-slate-200 bg-white shadow-sm dark:border-[#22304A] dark:bg-[#111B2E]">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1320px] text-left">
          <thead className="bg-slate-50 dark:bg-[#0B1220]">
            <tr className="border-b border-slate-200 dark:border-[#22304A]">
              {COLUMNS.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="whitespace-nowrap px-4 py-4 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#1A2740]">
            {visible.map((contact, index) => (
              <tr
                key={`${contact.fullName}-${index}`}
                className="h-[63px] transition-colors hover:bg-slate-50 dark:hover:bg-[#16233A]"
              >
                <td className="whitespace-nowrap px-4 text-[13px] font-bold text-slate-900 dark:text-white">
                  {contact.fullName}
                </td>
                <td className="px-4">
                  {contact.personLinkedInUrl || alwaysShowIcons ? (
                    <div className="flex items-center gap-2">
                      {contact.personLinkedInUrl ? (
                        <LinkedInButton url={contact.personLinkedInUrl} label={`${contact.fullName} on LinkedIn`} />
                      ) : (
                        <LinkedInUnavailable name={contact.fullName} />
                      )}
                      <ContactMessageButton contact={contact} />
                    </div>
                  ) : (
                    <Empty />
                  )}
                </td>
                <td className={CELL}>
                  {contact.company && companyHref ? (
                    <Link
                      href={companyHref}
                      title={`Open ${contact.company}`}
                      className="cursor-pointer rounded-sm underline-offset-2 transition-colors hover:text-indigo-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1 dark:hover:text-indigo-300 dark:focus-visible:ring-indigo-400 dark:focus-visible:ring-offset-[#111B2E]"
                    >
                      {contact.company}
                    </Link>
                  ) : (
                    contact.company ?? <Empty />
                  )}
                </td>
                <td className="px-4">
                  {contact.companyLinkedInUrl ? (
                    <LinkedInButton
                      url={contact.companyLinkedInUrl}
                      label={`${contact.company ?? "Company"} on LinkedIn`}
                      brand
                    />
                  ) : alwaysShowCompanyIcon ? (
                    <LinkedInUnavailable name={contact.company ?? "this company"} kind="page" />
                  ) : (
                    <Empty />
                  )}
                </td>
                <td className={`${CELL} max-w-[280px] truncate`} title={contact.jobTitle ?? undefined}>
                  {contact.jobTitle ?? <Empty />}
                </td>
                <td className={CELL}>
                  {contact.email ? (
                    <RevealableEmail value={contact.email} />
                  ) : (
                    <Unrevealed status={contact.emailStatus} kind="email" />
                  )}
                </td>
                <td className={CELL}>
                  {contact.mobile ? (
                    <a
                      href={`tel:${contact.mobile.replace(/[^\d+]/g, "")}`}
                      className="hover:text-indigo-600 dark:hover:text-indigo-300"
                    >
                      {contact.mobile}
                    </a>
                  ) : (
                    <Unrevealed status={contact.mobileStatus} kind="mobile" />
                  )}
                </td>
                <td className={CELL}>{contact.country ?? <Empty />}</td>
                <td className="px-4">
                  <ListsCell contact={contact} exhibitorId={exhibitorId} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hasMore && viewMoreHref ? (
        <div className="flex justify-center border-t border-slate-200 bg-slate-50/60 px-4 py-3 dark:border-[#22304A] dark:bg-[#0B1220]/60">
          <Link
            href={viewMoreHref}
            className="inline-flex items-center gap-1.5 rounded-[9px] bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500"
          >
            View more ({contacts.length} total)
            <ArrowRight className="size-4" />
          </Link>
        </div>
      ) : null}
    </div>
    </div>
    </ContactListsProvider>
  );
}
