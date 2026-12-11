/**
 * Import of free contact-discovery results (scripts/contact-discovery) into
 * the CRM. The database is injected so the rules are tested offline.
 *
 * - People go to ExhibitorContact with source "website", the page they were
 *   read from, emailType "personal" when the page published their address,
 *   and needsEnrichment when it did not.
 * - Company mailboxes (info@, sales@) go to ExhibitorCompanyEmail, never into
 *   a person's email.
 * - emailStatus stays null: a published address is not a verified one.
 * - country stays null: the company's country is not the person's location.
 * - A person the CRM already has (any source, the manual list or the show
 *   directory — by email, LinkedIn profile or name) is never duplicated. Only
 *   a row this importer wrote itself can gain a value it is missing; nothing
 *   is ever overwritten or blanked.
 */
import type { CompanyContact } from "@/lib/companies/company-contacts";
import { fold, type FoundEmail, type FoundPerson } from "@/lib/contact-discovery/extract";
import { linkedInProfileKey } from "@/lib/prospeo/map";

export const WEBSITE_SOURCE = "website";

export type WebsiteContactRow = {
  exhibitorId: string;
  source: typeof WEBSITE_SOURCE;
  externalId: string;
  linkedinKey: string | null;
  fullName: string;
  personLinkedInUrl: string | null;
  companyName: string;
  jobTitle: string | null;
  email: string | null;
  emailStatus: null;
  emailType: "personal" | null;
  country: null;
  sourcePage: string;
  needsEnrichment: boolean;
};

export type StoredContact = {
  id: string;
  source: string;
  fullName: string;
  email: string | null;
  personLinkedInUrl: string | null;
  jobTitle: string | null;
  sourcePage?: string | null;
};

export type DiscoveryStore = {
  exhibitorContact: {
    findMany(args: { where: { exhibitorId: string } }): Promise<StoredContact[]>;
    createMany(args: { data: WebsiteContactRow[]; skipDuplicates: boolean }): Promise<{ count: number }>;
    update(args: { where: { id: string }; data: Partial<WebsiteContactRow> }): Promise<unknown>;
  };
  exhibitorCompanyEmail: {
    createMany(args: {
      data: Array<{ exhibitorId: string; email: string; source: string; sourcePage: string }>;
      skipDuplicates: boolean;
    }): Promise<{ count: number }>;
  };
};

/** Stable id per person within an exhibitor: the published email, else the name. */
export function websiteExternalId(person: Pick<FoundPerson, "email" | "fullName">): string {
  return person.email ? `email:${person.email.toLowerCase()}` : `name:${fold(person.fullName)}`;
}

export function toWebsiteRow(exhibitorId: string, companyName: string, person: FoundPerson): WebsiteContactRow {
  const email = person.email?.trim().toLowerCase() || null;
  return {
    exhibitorId,
    source: WEBSITE_SOURCE,
    externalId: websiteExternalId(person),
    linkedinKey: linkedInProfileKey(person.linkedInUrl),
    fullName: person.fullName,
    personLinkedInUrl: person.linkedInUrl,
    companyName,
    jobTitle: person.jobTitle,
    email,
    emailStatus: null,
    emailType: email ? "personal" : null,
    country: null,
    sourcePage: person.sourceUrl,
    needsEnrichment: !email,
  };
}

const blank = (value: string | null | undefined) => !value || !value.trim() || value.trim() === "-";

type Known = { fullName: string; email: string | null; personLinkedInUrl: string | null; jobTitle: string | null; row?: StoredContact };

function findKnown(person: FoundPerson, known: Known[]): Known | undefined {
  const email = person.email?.toLowerCase();
  const linkedIn = linkedInProfileKey(person.linkedInUrl);
  const name = fold(person.fullName);
  return (
    (email && known.find((k) => k.email?.toLowerCase() === email)) ||
    (linkedIn && known.find((k) => linkedInProfileKey(k.personLinkedInUrl) === linkedIn)) ||
    known.find((k) => fold(k.fullName) === name)
  );
}

export type CompanyImportInput = {
  exhibitorId: string;
  companyName: string;
  people: FoundPerson[];
  genericEmails: FoundEmail[];
  /** What the People tab shows today apart from ExhibitorContact rows (manual list, show directory). */
  otherContacts: CompanyContact[];
};

export type CompanyImportResult = {
  exhibitorId: string;
  created: number;
  withEmail: number;
  needsEnrichment: number;
  /** Already in the CRM: left exactly as it is. */
  preserved: Array<{ fullName: string; matchedBy: string }>;
  /** Rows this importer wrote earlier that gained a missing value. */
  filled: number;
  companyEmails: number;
};

export async function importCompany(db: DiscoveryStore, input: CompanyImportInput): Promise<CompanyImportResult> {
  const rows = await db.exhibitorContact.findMany({ where: { exhibitorId: input.exhibitorId } });
  const known: Known[] = [
    ...rows.map((row) => ({ fullName: row.fullName, email: row.email, personLinkedInUrl: row.personLinkedInUrl, jobTitle: row.jobTitle, row })),
    ...input.otherContacts.map((c) => ({ fullName: c.fullName, email: c.email, personLinkedInUrl: c.personLinkedInUrl, jobTitle: c.jobTitle })),
  ];
  const result: CompanyImportResult = { exhibitorId: input.exhibitorId, created: 0, withEmail: 0, needsEnrichment: 0, preserved: [], filled: 0, companyEmails: 0 };

  const create: WebsiteContactRow[] = [];
  const batchKeys = new Set<string>();
  for (const person of input.people) {
    const match = findKnown(person, known);
    if (match) {
      // Only a row this importer wrote may gain a missing value; anything
      // else (Prospeo, manual list, show directory) is left untouched.
      if (match.row && match.row.source === WEBSITE_SOURCE) {
        const fill: Partial<WebsiteContactRow> = {};
        if (person.jobTitle && blank(match.row.jobTitle)) fill.jobTitle = person.jobTitle;
        if (person.linkedInUrl && blank(match.row.personLinkedInUrl)) {
          fill.personLinkedInUrl = person.linkedInUrl;
          fill.linkedinKey = linkedInProfileKey(person.linkedInUrl);
        }
        if (person.email && blank(match.row.email)) {
          fill.email = person.email.toLowerCase();
          fill.emailType = "personal";
          fill.needsEnrichment = false;
        }
        if (Object.keys(fill).length) {
          await db.exhibitorContact.update({ where: { id: match.row.id }, data: fill });
          result.filled += 1;
          continue;
        }
      }
      result.preserved.push({ fullName: person.fullName, matchedBy: match.row ? `${match.row.source} contact "${match.fullName}"` : `existing contact "${match.fullName}"` });
      continue;
    }
    const row = toWebsiteRow(input.exhibitorId, input.companyName, person);
    if (batchKeys.has(row.externalId)) continue;
    batchKeys.add(row.externalId);
    create.push(row);
  }

  if (create.length) {
    // skipDuplicates: the (exhibitorId, source, externalId) unique index makes a
    // repeated or interrupted import a no-op instead of a duplicate.
    const written = await db.exhibitorContact.createMany({ data: create, skipDuplicates: true });
    result.created = written.count;
    result.withEmail = create.filter((row) => row.email).length;
    result.needsEnrichment = create.filter((row) => row.needsEnrichment).length;
  }

  if (input.genericEmails.length) {
    const written = await db.exhibitorCompanyEmail.createMany({
      data: input.genericEmails.map((e) => ({ exhibitorId: input.exhibitorId, email: e.email.toLowerCase(), source: WEBSITE_SOURCE, sourcePage: e.sourceUrl })),
      skipDuplicates: true,
    });
    result.companyEmails = written.count;
  }
  return result;
}
