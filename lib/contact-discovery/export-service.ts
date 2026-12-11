/**
 * Review workbook + per-event CSVs from a run's progress state. Researched
 * contacts and imported contacts are kept visibly separate (Import Status).
 */
import type { CompanyProgress, RunState, TrackedContact } from "@/lib/contact-discovery/batch-processor";
import { buildXlsx, toCsv, type Sheet } from "@/lib/contact-discovery/xlsx";

export type EventMeta = { slug: string; name: string; totalExhibitors: number };

const CONTACT_HEADER = [
  "Event", "Company", "Employee Name", "Job Title", "Department", "Professional Email", "Email Type", "Email Source URL", "Email Evidence",
  "LinkedIn", "Phone", "Country", "Website", "Domain", "Data Source(s)", "Source URL", "Collected", "Confidence", "Import Status", "Status Reason",
];

function contactRow(c: CompanyProgress, t: TrackedContact, eventName: string) {
  return [
    eventName, c.companyName, t.fullName, t.jobTitle, t.department, t.email, t.email ? "Published individual professional email" : "No publicly available email found",
    t.emailSourceUrl, t.emailEvidence?.slice(0, 300), t.personLinkedInUrl, t.phone, t.country, t.website, t.domain,
    Array.from(new Set(t.sources.map((s) => s.sourceType))).join("; "), t.sources[0]?.sourceUrl, t.collectedAt.slice(0, 10), t.confidence, t.status, t.statusReason,
  ];
}

export function summariseEvent(meta: EventMeta, companies: CompanyProgress[]) {
  const contacts = companies.flatMap((c) => c.contacts);
  const people = contacts.filter((t) => t.status !== "Not Eligible");
  return {
    event: meta.name,
    slug: meta.slug,
    totalExhibitors: meta.totalExhibitors,
    previouslyProcessed: companies.filter((c) => c.status === "Skipped - already has contacts").length,
    skippedNoWebsite: companies.filter((c) => c.status === "Skipped - no website on record").length,
    researched: companies.filter((c) => ["Contacts Found", "No Public Contacts Found", "Imported", "Import Failed", "Verification Failed"].includes(c.status)).length,
    researchFailed: companies.filter((c) => c.status === "Research Failed").length,
    withContacts: companies.filter((c) => c.status === "Contacts Found" || c.status === "Imported").length,
    noPublicContacts: companies.filter((c) => c.status === "No Public Contacts Found").length,
    employeesDiscovered: people.length,
    individualEmails: people.filter((t) => t.email).length,
    generalEmails: companies.reduce((n, c) => n + c.generalEmails.filter((g) => g.kind === "shared inbox").length, 0),
    linkedInProfiles: people.filter((t) => t.personLinkedInUrl).length,
    eligibleNotImported: contacts.filter((t) => t.status === "Eligible (dry run)").length,
    imported: contacts.filter((t) => t.status === "Imported").length,
    duplicates: contacts.filter((t) => t.status === "Duplicate Skipped").length,
    importFailures: contacts.filter((t) => t.status === "Import Failed").length,
    verificationFailures: contacts.filter((t) => t.status === "Verification Failed").length,
    remaining: Math.max(0, meta.totalExhibitors - companies.filter((c) => c.status !== "Pending" && c.status !== "Researching").length),
  };
}

export function buildReports(state: RunState, events: EventMeta[]): { workbook: Buffer; eventCsv: Record<string, string>; summaries: ReturnType<typeof summariseEvent>[] } {
  const byEvent = new Map(events.map((e) => [e.slug, Object.values(state.companies).filter((c) => c.eventSlug === e.slug)]));
  const nameOf = (slug: string) => events.find((e) => e.slug === slug)?.name ?? slug;
  const all = Object.values(state.companies).sort((a, b) => a.eventSlug.localeCompare(b.eventSlug) || (a.batch ?? 0) - (b.batch ?? 0) || a.companyName.localeCompare(b.companyName));
  const summaries = events.map((e) => summariseEvent(e, byEvent.get(e.slug) ?? []));

  const people = all.flatMap((c) => c.contacts.filter((t) => t.status !== "Not Eligible").map((t) => contactRow(c, t, nameOf(c.eventSlug))));
  const sheets: Sheet[] = [
    {
      name: "Event Summary",
      rows: [
        ["Event", "Slug", "Total exhibitors", "Previously processed", "Skipped (no website)", "Researched", "Research failed", "With contacts", "No public contacts", "Employees discovered", "Individual emails", "General company emails", "LinkedIn profiles", "Eligible, not imported", "Imported", "Duplicates skipped", "Import failures", "Verification failures", "Remaining"],
        ...summaries.map((s) => Object.values(s) as Array<string | number>),
      ],
    },
    {
      name: "Company Summary",
      rows: [
        ["Event", "Batch", "Company", "Website", "Status", "Reason", "Pages visited", "People found", "Individual emails", "General emails", "Imported", "Sources tried"],
        ...all.map((c) => [
          nameOf(c.eventSlug), c.batch ?? "", c.companyName, c.website, c.status, c.reason, c.pagesVisited,
          c.contacts.filter((t) => t.status !== "Not Eligible").length, c.contacts.filter((t) => t.email && t.status !== "Not Eligible").length,
          c.generalEmails.length, c.contacts.filter((t) => t.status === "Imported").length, c.sources.map((s) => `${s.source}: ${s.outcome}`).join(" | "),
        ]),
      ],
    },
    { name: "All Discovered Contacts", rows: [CONTACT_HEADER, ...people] },
    { name: "Public Professional Emails", rows: [CONTACT_HEADER, ...people.filter((r) => r[5])] },
    {
      name: "General Company Emails",
      rows: [
        ["Event", "Company", "Email", "Type", "Source URL", "Evidence", "Collected"],
        ...all.flatMap((c) => c.generalEmails.map((g) => [nameOf(c.eventSlug), c.companyName, g.email, g.kind, g.sourceUrl, g.evidence.slice(0, 300), g.collectedAt.slice(0, 10)])),
      ],
    },
    { name: "Duplicate Contacts", rows: [CONTACT_HEADER, ...all.flatMap((c) => c.contacts.filter((t) => t.status === "Duplicate Skipped").map((t) => contactRow(c, t, nameOf(c.eventSlug))))] },
    { name: "No Public Email Found", rows: [CONTACT_HEADER, ...people.filter((r) => !r[5])] },
    {
      name: "Research Errors",
      rows: [
        ["Event", "Company", "Status", "Reason / error"],
        ...all.filter((c) => c.status === "Research Failed" || c.status.startsWith("Skipped") || c.status.endsWith("Failed")).map((c) => [nameOf(c.eventSlug), c.companyName, c.status, c.reason]),
        ...all.flatMap((c) => c.contacts.filter((t) => t.status === "Not Eligible").map((t) => [nameOf(c.eventSlug), c.companyName, `Not eligible: ${t.fullName}`, t.statusReason])),
      ],
    },
    {
      name: "Source References",
      rows: [
        ["Event", "Company", "Employee", "Source type", "Source URL", "Evidence"],
        ...all.flatMap((c) => c.contacts.flatMap((t) => t.sources.map((s) => [nameOf(c.eventSlug), c.companyName, t.fullName, s.sourceType, s.sourceUrl, s.evidence.slice(0, 300)]))),
      ],
    },
    {
      name: "Batch and Import Progress",
      rows: [
        ["Mode", state.mode],
        ["Started", state.startedAt],
        ["Updated", state.updatedAt],
        ["Last completed", state.lastCompleted ? `${nameOf(state.lastCompleted.eventSlug)} · batch ${state.lastCompleted.batch} · ${state.lastCompleted.companyName}` : "-"],
        ["Next pending", state.nextPending ? `${nameOf(state.nextPending.eventSlug)} · batch ${state.nextPending.batch} · ${state.nextPending.companyName}` : "none"],
        [],
        ["Event", "Batch", "Companies", "Statuses"],
        ...Array.from(new Set(all.filter((c) => c.batch).map((c) => `${c.eventSlug}|${c.batch}`))).map((k) => {
          const [slug, batch] = k.split("|");
          const cs = all.filter((c) => c.eventSlug === slug && String(c.batch) === batch);
          return [nameOf(slug), Number(batch), cs.map((c) => c.companyName).join("; "), cs.map((c) => c.status).join("; ")];
        }),
      ],
    },
  ];
  const eventCsv: Record<string, string> = {};
  for (const e of events) {
    const cs = byEvent.get(e.slug) ?? [];
    eventCsv[e.slug] = toCsv([
      ["Company", "Employee Name", "Job Title", "Professional Email", "LinkedIn", "Phone", "Source URL", "Confidence", "Import Status", "Status Reason"],
      ...cs.flatMap((c) =>
        c.contacts.filter((t) => t.status !== "Not Eligible").map((t) => [c.companyName, t.fullName, t.jobTitle, t.email, t.personLinkedInUrl, t.phone, t.emailSourceUrl ?? t.sources[0]?.sourceUrl, t.confidence, t.status, t.statusReason])
      ),
    ]);
  }
  return { workbook: buildXlsx(sheets), eventCsv, summaries };
}
