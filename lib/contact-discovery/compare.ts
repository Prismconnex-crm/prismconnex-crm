/**
 * What importing a discovered person would do, against the contacts the CRM
 * already shows for that exhibitor (manual list, show directory, imported
 * rows). Pure. Existing data is never replaced: a match can only gain a value
 * it is missing.
 */
import type { CompanyContact } from "@/lib/companies/company-contacts";
import { fold, type FoundPerson } from "@/lib/contact-discovery/extract";
import { linkedInProfileKey } from "@/lib/prospeo/map";

export type CrmStatus =
  /** Not in the CRM. */
  | "new"
  /** In the CRM without an email; the site publishes one. */
  | "adds-email"
  /** In the CRM; the site adds a missing job title or LinkedIn. */
  | "adds-details"
  /** In the CRM with everything the site has. */
  | "already-in-crm";

export type ComparedPerson = FoundPerson & { crmStatus: CrmStatus; crmMatch: string | null; fills: string[] };

const blank = (value: string | null | undefined) => !value || !value.trim() || value.trim() === "-";

export function compareWithCrm(found: FoundPerson[], existing: CompanyContact[]): ComparedPerson[] {
  return found.map((person) => {
    const email = person.email?.toLowerCase() ?? null;
    const linkedIn = linkedInProfileKey(person.linkedInUrl);
    const name = fold(person.fullName);
    const match =
      (email && existing.find((contact) => contact.email?.toLowerCase() === email)) ||
      (linkedIn && existing.find((contact) => linkedInProfileKey(contact.personLinkedInUrl) === linkedIn)) ||
      existing.find((contact) => fold(contact.fullName) === name) ||
      null;
    if (!match) return { ...person, crmStatus: "new", crmMatch: null, fills: [] };

    const fills: string[] = [];
    if (email && blank(match.email)) fills.push("email");
    if (person.jobTitle && blank(match.jobTitle)) fills.push("jobTitle");
    if (person.linkedInUrl && blank(match.personLinkedInUrl)) fills.push("linkedIn");
    const crmStatus: CrmStatus = fills.includes("email") ? "adds-email" : fills.length ? "adds-details" : "already-in-crm";
    return { ...person, crmStatus, crmMatch: match.fullName, fills };
  });
}
