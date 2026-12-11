/**
 * Turns one company's raw findings (website crawl + public registries) into
 * contact candidates: one row per person, merged across sources, each with an
 * eligibility decision, a confidence level and the evidence behind it.
 *
 * Eligible for the People tab:
 *  - a named person whose own-domain address carries their name (website), or
 *  - a schema.org Person with a job title and no other organisation named, or
 *  - an active Companies House officer (exact company-name match), or
 *  - a current Wikidata CEO / chair / director (matched by official website).
 * Never eligible: shared inboxes (reported separately), personal-looking
 * addresses printed without a name, people affiliated with another
 * organisation (advisors, partners), off-domain addresses.
 */
import type { CrawlResult } from "@/lib/contact-discovery/crawl";
import { linkedInSlugMatches, personNameKey } from "@/lib/contact-discovery/extract";
import { companyNameKey, type RegistryPerson } from "@/lib/contact-discovery/registries";

export type Confidence = "high" | "medium" | "low";
export type EmailKind = "individual" | "none";

export type ContactEvidence = { sourceType: string; sourceUrl: string; evidence: string };

export type ContactCandidate = {
  exhibitorId: string;
  companyName: string;
  fullName: string;
  jobTitle: string | null;
  department: string | null;
  email: string | null;
  emailKind: EmailKind;
  emailSourceUrl: string | null;
  emailEvidence: string | null;
  phone: string | null;
  personLinkedInUrl: string | null;
  country: string | null;
  website: string | null;
  domain: string | null;
  sources: ContactEvidence[];
  collectedAt: string;
  confidence: Confidence;
  eligible: boolean;
  ineligibleReason: string | null;
};

export type GeneralEmail = {
  exhibitorId: string;
  companyName: string;
  email: string;
  kind: "shared inbox" | "personal address, no name published";
  sourceUrl: string;
  evidence: string;
  collectedAt: string;
};

export type CompanyInput = {
  exhibitorId: string;
  companyName: string;
  country: string | null;
  website: string | null;
};

const DEPARTMENTS: Array<[RegExp, string]> = [
  [/\b(ceo|chief executive|founder|co-?founder|owner|president|managing director|general manager|chair\w*|executive director|director general)\b/i, "Executive"],
  [/\b(sales|business development|account|commercial|key account|bdm)\b/i, "Sales"],
  [/\b(marketing|brand|communications?|pr\b|press|media|e-?commerce)\b/i, "Marketing & Communications"],
  [/\b(partner(ship)?s?|channel|alliances?)\b/i, "Partnerships"],
  [/\b(finance|cfo|accounting|controller|treasur)\b/i, "Finance"],
  [/\b(hr|human resources|people|talent|recruit)\b/i, "Human Resources"],
  [/\b(cto|engineer\w*|technical|technology|it\b|developer|r&d|research)\b/i, "Technology & Engineering"],
  [/\b(operations|coo|logistics|supply|procurement|production)\b/i, "Operations"],
  [/\b(legal|compliance|data protection|dpo|counsel|secretary)\b/i, "Legal & Compliance"],
  [/\b(support|customer|service)\b/i, "Customer Support"],
];

/** Department only when the job title itself names it — never invented. */
export function departmentFor(jobTitle: string | null): string | null {
  if (!jobTitle) return null;
  for (const [re, dept] of DEPARTMENTS) if (re.test(jobTitle)) return dept;
  return null;
}

type Draft = Omit<ContactCandidate, "department" | "confidence" | "eligible" | "ineligibleReason"> & {
  rank: number;
  blockers: string[];
};

function confidenceOf(d: Draft): Confidence {
  const types = new Set(d.sources.map((s) => s.sourceType));
  if (d.email && d.jobTitle) return "high";
  if (types.has("Companies House")) return "high";
  if (d.email) return types.size > 1 ? "high" : "medium";
  if (types.size > 1) return "high";
  if (types.has("Official website (structured data)") || types.has("Wikidata")) return "medium";
  return "low";
}

export function buildCandidates(
  company: CompanyInput,
  crawl: CrawlResult | null,
  registryPeople: RegistryPerson[],
  collectedAt: string
): { contacts: ContactCandidate[]; generalEmails: GeneralEmail[] } {
  const drafts = new Map<string, Draft>();
  const generalEmails: GeneralEmail[] = [];
  const base = {
    exhibitorId: company.exhibitorId,
    companyName: company.companyName,
    country: company.country,
    website: crawl?.finalUrl ?? company.website,
    domain: crawl?.domain ?? null,
    collectedAt,
  };

  const upsert = (incoming: Omit<Draft, keyof typeof base | "sources"> & { source: ContactEvidence }) => {
    const key = personNameKey(incoming.fullName);
    if (!key || key.split(" ").length < 2) return;
    const prior = drafts.get(key);
    if (!prior) {
      const { source, ...rest } = incoming;
      drafts.set(key, { ...base, ...rest, sources: [source] });
      return;
    }
    // Merge: keep the richest identity; fill blanks; never overwrite a value.
    if (!prior.email && incoming.email) {
      prior.email = incoming.email;
      prior.emailKind = "individual";
      prior.emailSourceUrl = incoming.emailSourceUrl;
      prior.emailEvidence = incoming.emailEvidence;
    }
    prior.jobTitle ??= incoming.jobTitle;
    prior.phone ??= incoming.phone;
    prior.personLinkedInUrl ??= incoming.personLinkedInUrl;
    if (incoming.fullName.split(" ").length > prior.fullName.split(" ").length && incoming.rank >= prior.rank) prior.fullName = incoming.fullName;
    prior.rank = Math.max(prior.rank, incoming.rank);
    prior.blockers = prior.blockers.length && incoming.blockers.length === 0 ? [] : prior.blockers;
    if (!prior.sources.some((s) => s.sourceUrl === incoming.source.sourceUrl && s.sourceType === incoming.source.sourceType)) prior.sources.push(incoming.source);
  };

  for (const e of crawl?.emails ?? []) {
    if (!e.ownDomain) continue; // distributors, agencies, parent groups: not this company's people
    if (e.kind === "shared") {
      generalEmails.push({ ...base, email: e.email, kind: "shared inbox", sourceUrl: e.sourceUrl, evidence: e.context ?? "", collectedAt });
      continue;
    }
    if (!e.fullName) {
      generalEmails.push({ ...base, email: e.email, kind: "personal address, no name published", sourceUrl: e.sourceUrl, evidence: e.context ?? "", collectedAt });
      continue;
    }
    upsert({
      fullName: e.fullName,
      jobTitle: e.jobTitle,
      email: e.email,
      emailKind: "individual",
      emailSourceUrl: e.sourceUrl,
      emailEvidence: e.context,
      phone: e.phone,
      personLinkedInUrl: null,
      rank: 3,
      blockers: [],
      source: { sourceType: "Official website", sourceUrl: e.sourceUrl, evidence: e.context ?? "" },
    });
  }

  const ownName = companyNameKey(company.companyName);
  for (const p of crawl?.people ?? []) {
    const blockers: string[] = [];
    if (!p.jobTitle) blockers.push("Named on the website without a job title");
    if (p.organisation && companyNameKey(p.organisation) !== ownName) blockers.push(`Affiliated with another organisation (${p.organisation}) — advisor or partner, not an employee`);
    const ownEmail = p.email && crawl?.ownRoots.some((r) => p.email!.endsWith("@" + r) || p.email!.endsWith("." + r)) ? p.email : null;
    upsert({
      fullName: p.fullName,
      jobTitle: p.jobTitle,
      email: ownEmail,
      emailKind: ownEmail ? "individual" : "none",
      emailSourceUrl: ownEmail ? p.sourceUrl : null,
      emailEvidence: ownEmail ? `schema.org Person email on ${p.sourceUrl}` : null,
      phone: null,
      personLinkedInUrl: p.linkedin,
      rank: 2,
      blockers,
      source: { sourceType: "Official website (structured data)", sourceUrl: p.sourceUrl, evidence: `schema.org Person "${p.fullName}"${p.jobTitle ? `, ${p.jobTitle}` : ""}` },
    });
  }

  for (const r of registryPeople) {
    upsert({
      fullName: r.fullName,
      jobTitle: r.jobTitle,
      email: null,
      emailKind: "none",
      emailSourceUrl: null,
      emailEvidence: null,
      phone: null,
      personLinkedInUrl: null,
      rank: r.sourceType === "Companies House" ? 2 : 1,
      blockers: [],
      source: { sourceType: r.sourceType, sourceUrl: r.sourceUrl, evidence: r.evidence },
    });
  }

  // LinkedIn links the company itself publishes, attached only to a person whose name is in the slug.
  for (const l of crawl?.linkedIn ?? []) {
    for (const d of Array.from(drafts.values())) {
      if (!d.personLinkedInUrl && linkedInSlugMatches(l.url, d.fullName)) {
        d.personLinkedInUrl = l.url;
        d.sources.push({ sourceType: "Official website (LinkedIn link)", sourceUrl: l.sourceUrl, evidence: `Profile link ${l.url} published on the company site` });
      }
    }
  }

  const contacts: ContactCandidate[] = Array.from(drafts.values()).map(({ rank: _rank, blockers, ...d }) => ({
    ...d,
    department: departmentFor(d.jobTitle),
    confidence: confidenceOf({ ...d, rank: 0, blockers }),
    eligible: blockers.length === 0,
    ineligibleReason: blockers.length ? blockers.join("; ") : null,
  }));
  return { contacts, generalEmails };
}
